/* eslint-disable */
// Restart v2 (specs/j-v2.md) T1/T2 fixture: the PRODUCTION startTracing (real HTTP and Fastify
// instrumentation, injected in-memory exporter behind the redacting wrapper) with
//   - a Fastify app (logger built from the package's buildLoggerOptions) serving
//     /items/:id, hit by a real http client with query values, a user-agent and other headers;
//   - an outgoing http client call to a second local server with userinfo, a query and a
//     fragment-looking path part in the target.
// It prints one RESULT line: every exported span (all carriers) and the raw Fastify log text.
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { buildLoggerOptions } from '@document-translator/logger';
import { startTracing } from '../../index';
import { dumpSpan, emit } from './dump';

async function main() {
  const exporter = new InMemorySpanExporter();
  const handle = startTracing(
    { ...process.env, OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' } as NodeJS.ProcessEnv,
    { serviceName: 'test-service', exporter, flushDelayMs: 10 } as any,
  );
  if (!handle) throw new Error('startTracing returned null with an endpoint configured');

  const http = require('http');
  const logs: string[] = [];
  const fastify = require('fastify');
  const app = fastify({
    logger: {
      ...buildLoggerOptions({ name: 'test-service', level: 'info' }),
      stream: { write: (chunk: string) => void logs.push(chunk) },
    },
  });
  app.get('/items/:id', async () => ({ ok: true }));
  await app.listen({ port: 0, host: '127.0.0.1' });
  const port = app.server.address().port;

  // a second server the instrumented client calls (outgoing client span)
  const downstream = http.createServer((_req: any, res: any) => res.end('ok'));
  await new Promise<void>((r) => downstream.listen(0, '127.0.0.1', r));
  const dport = downstream.address().port;

  const get = (opts: Record<string, unknown>) =>
    new Promise<number>((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', method: 'GET', ...opts }, (res: any) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end();
    });

  const statuses = [
    await get({
      port,
      path: '/items/SEG_T1_77?qname_alpha=QVAL_T1_ALPHA&qname_beta=QVAL_T1_BETA&token=LEAK_T1_TOKEN',
      headers: {
        'user-agent': 'UA_T2_visible/1.0',
        'x-request-id': 'req-T2.id_1',
        authorization: 'Bearer LEAK_T2_AUTH',
        cookie: 'sid=LEAK_T2_COOKIE',
        'x-custom-hdr': 'HDRVAL_T2_CUSTOM',
        referer: 'http://r.example/?token=LEAK_T2_REFERER',
      },
    }),
    await get({
      port,
      path: '/items/SEG_T1_88?next=%2Fcb%3Ftoken%3DLEAK_T1_ENC&x=%252Fcb%253Ftoken%253DLEAK_T1_DBL',
      headers: { 'user-agent': 'u'.repeat(300) },
    }),
    // outgoing: userinfo in the URL + query values; the downstream answers any path.
    await new Promise<number>((resolve, reject) => {
      const req = http.request(
        `http://client_user:LEAK_T1_USERINFO@127.0.0.1:${dport}/out/CLIENTSEG_T1?qname_out=QVAL_T1_OUT&api_key=LEAK_T1_OUTKEY`,
        (res: any) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        },
      );
      req.on('error', reject);
      req.end();
    }),
  ];

  await new Promise((r) => setTimeout(r, 150));
  await handle.tracerProvider.forceFlush();
  emit({ statuses, logs, spans: exporter.getFinishedSpans().map(dumpSpan) });
  downstream.close();
  await app.close();
  await handle.shutdown();
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
});
