/* eslint-disable */
// AC8 (HTTP): an inbound request carrying `traceparent` must yield a server span
// in the same trace, and an outbound call made inside the handler must carry a
// `traceparent` of that trace.
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { startTracing } from '../../index';
import { dumpSpan, emit } from './dump';

export const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
export const PARENT_SPAN_ID = 'b7ad6b7169203331';

async function main() {
  const exporter = new InMemorySpanExporter();
  const handle = startTracing(
    {
      ...process.env,
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9',
    } as NodeJS.ProcessEnv,
    { serviceName: 'test-service', exporter, flushDelayMs: 10 } as any,
  );
  if (!handle) throw new Error('startTracing returned null with an endpoint configured');

  const http = require('http');
  let echoed: string | undefined;
  const downstream = http.createServer((req: any, res: any) => {
    echoed = req.headers.traceparent;
    res.end('down');
  });
  await new Promise<void>((r) => downstream.listen(0, '127.0.0.1', r));
  const upstream = http.createServer((req: any, res: any) => {
    http
      .get({ host: '127.0.0.1', port: downstream.address().port, path: '/down' }, (r: any) => {
        r.resume();
        r.on('end', () => res.end('up'));
      })
      .on('error', () => res.end('err'));
  });
  await new Promise<void>((r) => upstream.listen(0, '127.0.0.1', r));

  // The caller is a raw socket, not `http.get`: an in-process http client would be
  // instrumented, and its hand-set traceparent would be overwritten (or need a skip
  // hook in production code). The caller is another service, so it is not traced here.
  const net = require('net');
  await new Promise<void>((resolve, reject) => {
    const socket = net.connect(upstream.address().port, '127.0.0.1', () => {
      socket.write(
        'GET /up HTTP/1.1\r\nHost: 127.0.0.1\r\n' +
          `traceparent: 00-${TRACE_ID}-${PARENT_SPAN_ID}-01\r\nConnection: close\r\n\r\n`,
      );
    });
    socket.on('data', () => undefined);
    socket.on('end', () => resolve());
    socket.on('error', reject);
  });
  await new Promise((r) => setTimeout(r, 100));
  await handle.tracerProvider.forceFlush();
  emit({
    spans: exporter.getFinishedSpans().map(dumpSpan),
    echoedTraceparent: echoed,
    traceId: TRACE_ID,
    parentSpanId: PARENT_SPAN_ID,
  });
  upstream.close();
  downstream.close();
  await handle.shutdown();
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
});
