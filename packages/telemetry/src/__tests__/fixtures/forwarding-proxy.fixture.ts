/* eslint-disable */
// Review r1 (lane j): a service that forwards the inbound request headers to a
// downstream call (a proxy, a BFF passing `traceparent` along by copying headers).
// The downstream must see a traceparent minted by THIS process (its client span),
// so the downstream server span is a child of this service's work, not a sibling
// of it hanging off the original caller. The caller request is written on a raw
// `net` socket, so it is never touched by the http instrumentation, whatever
// `ignoreOutgoingRequestHook` does.
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { startTracing } from '../../index';
import { dumpSpan, emit } from './dump';

export const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
export const CALLER_SPAN_ID = 'b7ad6b7169203331';

async function main() {
  const exporter = new InMemorySpanExporter();
  const handle = startTracing(
    { ...process.env, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' } as NodeJS.ProcessEnv,
    { serviceName: 'test-service', exporter, flushDelayMs: 10 } as any,
  );
  if (!handle) throw new Error('startTracing returned null with an endpoint configured');

  const http = require('http');
  const net = require('net');
  let echoed: string | undefined;
  const downstream = http.createServer((req: any, res: any) => {
    echoed = req.headers.traceparent;
    res.end('down');
  });
  await new Promise<void>((r) => downstream.listen(0, '127.0.0.1', r));
  const proxy = http.createServer((req: any, res: any) => {
    http
      .get(
        {
          host: '127.0.0.1',
          port: downstream.address().port,
          path: '/down',
          // the forwarding step: inbound trace headers copied onto the outbound call
          headers: { traceparent: req.headers.traceparent },
        },
        (r: any) => {
          r.resume();
          r.on('end', () => res.end('up'));
        },
      )
      .on('error', () => res.end('err'));
  });
  await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));

  await new Promise<void>((resolve, reject) => {
    const socket = net.connect(proxy.address().port, '127.0.0.1', () => {
      socket.write(
        'GET /up HTTP/1.1\r\nHost: 127.0.0.1\r\n' +
          `traceparent: 00-${TRACE_ID}-${CALLER_SPAN_ID}-01\r\nConnection: close\r\n\r\n`,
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
    callerSpanId: CALLER_SPAN_ID,
  });
  proxy.close();
  downstream.close();
  await handle.shutdown();
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
});
