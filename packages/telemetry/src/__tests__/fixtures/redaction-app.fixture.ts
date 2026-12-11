/* eslint-disable */
// AC1 fixture: the PRODUCTION startTracing (real instrumentation, injected
// in-memory exporter behind the redacting wrapper), a real http server and a real
// http client in one node process. The handler contains the emitters the spec
// requires so each mutation can go red:
//   (i)  logs {req:{url,headers}}, a child with `headers` bindings, and the
//        sensitive body fields under their sensitive keys;
//   (ii) creates a user span whose attribute `http.request.header.authorization`
//        is copied from the real request header (instrumentation-http emits no
//        request headers by default, so a header carrier must be created here).
// The handler never records the body under a non-sensitive key: the `note` field
// (MARKER_BODY) is read but not emitted. A body serializer or body-derived
// attribute added later is what AC4 mutation (2) makes go red.
import { trace } from '@opentelemetry/api';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { AppError, createLogger } from '@document-translator/logger';
import { startTracing } from '../../index';
import * as telemetryPkg from '../../index';
import { dumpSpan, emit } from './dump';
import { V } from './values';

// J5 (specs/j-v3.md): `msg` is written only when it is a registered fixed text. This fixture's two
// literals are registered through the one registry there is (an AppError's static message, J4).
// The classes are built with an `any` base so the file compiles before and after the J4 change.
for (const text of ['incoming', 'child line']) {
  const Fixed = class extends (AppError as any) {
    static readonly message = text;
    readonly code = 'FIXTURE_MSG';
    constructor() {
      super();
    }
  };
  void Fixed; // JR2: registered when the class is DEFINED
}

// S8: span and event names are closed; this fixture's names are registered.
(telemetryPkg as any).defineSpanNames?.(['user-span']);
(telemetryPkg as any).defineEventNames?.(['login']);

async function main() {
  const exporter = new InMemorySpanExporter();
  const handle = startTracing(
    {
      ...process.env,
      SERVICE_NAME: 'test-service',
      OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9',
      OTEL_EXPORTER_OTLP_HEADERS: `x-api-key=${V.otlpHeader}`,
      OTEL_INGEST_TOKEN: V.ingestToken,
      OTEL_RESOURCE_ATTRIBUTES: `service.api_token=${V.resourceSecret}`,
    } as NodeJS.ProcessEnv,
    { serviceName: 'test-service', exporter, flushDelayMs: 10 } as any,
  );
  if (!handle) throw new Error('startTracing returned null with an endpoint configured');

  const http = require('http');
  const logs: string[] = [];
  const logger = createLogger({ name: 'test-service', level: 'trace' }, {
    write: (chunk: string) => {
      logs.push(chunk);
    },
  } as any);
  const tracer = trace.getTracer('redaction-fixture');

  const server = http.createServer((req: any, res: any) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      void body.note; // read, deliberately never emitted
      logger.info(
        {
          req: { url: req.url, headers: req.headers },
          user: { password: body.password, email: body.email, phone: body.phone },
        },
        'incoming',
      );
      logger.child({ headers: req.headers }).info('child line');
      tracer.startActiveSpan('user-span', (span) => {
        span.setAttribute('http.request.header.authorization', req.headers.authorization);
        span.setAttribute('http.request.header.cookie', req.headers.cookie);
        span.setAttribute('user.email', body.email);
        span.setAttribute('app.target', req.url);
        span.addEvent('login', { 'event.password': body.password });
        span.end();
      });
      res.end('ok');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));

  const payload = JSON.stringify({
    password: V.password,
    email: V.email,
    phone: V.phone,
    note: V.bodyMarker,
  });
  await new Promise<void>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: server.address().port,
        method: 'POST',
        path: `/login?token=${V.queryToken}`,
        headers: {
          'content-type': 'application/json',
          Authorization: V.authorization,
          Cookie: V.cookie,
        },
      },
      (res: any) => {
        res.resume();
        res.on('end', () => resolve());
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
  await new Promise((r) => setTimeout(r, 100));
  await handle.tracerProvider.forceFlush();
  const spans = exporter.getFinishedSpans().map(dumpSpan);
  emit({ logs, spans });
  server.close();
  await handle.shutdown();
  process.exit(0);
}

main().catch((err) => {
  process.stderr.write(String(err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
});
