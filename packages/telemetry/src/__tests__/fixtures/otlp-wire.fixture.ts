/* eslint-disable */
// Reviewer fixture (lane j): the PRODUCTION export path with NO injected exporter.
// startTracing and createAppMetrics build their own OTLP/HTTP exporters and push to a
// local collector stand-in; the fixture prints the raw request bodies it received.
// Runs in a node subprocess because the OTLP/HTTP transport loads `http` with a dynamic
// import() (otlp-exporter-base build/src/transport/http-exporter-transport.js:37), which
// jest rejects without --experimental-vm-modules: under jest nothing would be exported.
import http from 'node:http';
import zlib from 'node:zlib';
import { trace } from '@opentelemetry/api';
import { createAppMetrics, startTracing } from '../../index';
import { emit } from './dump';
import * as telemetry from '../../index';

// S8: span names are closed; the fixture's one span name is registered.
(telemetry as any).defineSpanNames?.(['wire-span']);

async function main() {
  const bodies: Array<{ path: string; body: string }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      let buf = Buffer.concat(chunks);
      if (req.headers['content-encoding'] === 'gzip') buf = zlib.gunzipSync(buf);
      bodies.push({ path: req.url ?? '', body: buf.toString('utf8') });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const endpoint = `http://127.0.0.1:${(server.address() as any).port}`;
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    OTEL_EXPORTER_OTLP_ENDPOINT: endpoint,
    OTEL_INGEST_TOKEN: 'LEAK_INGEST_WIRE',
    OTEL_EXPORTER_OTLP_HEADERS: 'x-api-key=LEAK_HDR_WIRE',
    OTEL_RESOURCE_ATTRIBUTES:
      'service.api_token=LEAK_RES_WIRE,service.repository=https://git.test/r?token=LEAK_RESQ_WIRE',
  } as NodeJS.ProcessEnv;

  const handle = startTracing(env, { serviceName: 'test-service', flushDelayMs: 10 } as any);
  if (!handle) throw new Error('startTracing returned null with an endpoint configured');
  const s = trace.getTracer('wire').startSpan('wire-span');
  s.setAttribute('http.request.header.authorization', 'Bearer LEAK_WIRE_AUTH');
  s.setAttribute('app.target', '/p?token=LEAK_WIRE_Q&ok=1');
  s.end();
  await handle.tracerProvider.forceFlush();
  await handle.shutdown();

  const m: any = createAppMetrics(env, { serviceName: 'test-service' } as any);
  m.recordHttpRequest(
    { method: 'GET', route: '/cb?token=LEAK_ROUTE_WIRE', status_code: '404' },
    0.01,
  );
  await m.forceFlush();
  await m.shutdown();

  await new Promise<void>((r) => server.close(() => r()));
  emit({
    metricsEnabled: m.enabled,
    traces: bodies.filter((b) => b.path.endsWith('/v1/traces')).map((b) => b.body),
    metrics: bodies.filter((b) => b.path.endsWith('/v1/metrics')).map((b) => b.body),
  });
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
});
