/* eslint-disable */
// AC9 fixture: a Fastify route yields a span carrying the route TEMPLATE, and the
// Fastify built-in logger, fed buildLoggerOptions, masks the query string of the
// logged `req.url`.
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { buildLoggerOptions } from '@document-translator/logger';
import { startTracing } from '../../index';
import { dumpSpan, emit } from './dump';
import { V } from './values';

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

  const logs: string[] = [];
  const fastify = require('fastify');
  const app = fastify({
    logger: {
      ...buildLoggerOptions({ name: 'test-service', level: 'info' }),
      stream: {
        write: (chunk: string) => {
          logs.push(chunk);
        },
      },
    },
  });
  app.get('/items/:id', async () => ({ ok: true }));
  await app.ready();
  const res = await app.inject({ method: 'GET', url: `/items/42?token=${V.queryToken}` });
  await new Promise((r) => setTimeout(r, 100));
  await handle.tracerProvider.forceFlush();
  emit({
    status: res.statusCode,
    logs,
    spans: exporter.getFinishedSpans().map(dumpSpan),
  });
  await app.close();
  await handle.shutdown();
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
});
