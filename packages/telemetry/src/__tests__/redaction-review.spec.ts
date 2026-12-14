/* eslint-disable @typescript-eslint/no-explicit-any */
import { context, metrics as metricsApi, propagation, trace } from '@opentelemetry/api';
import {
  CompositePropagator,
  W3CBaggagePropagator,
  W3CTraceContextPropagator,
} from '@opentelemetry/core';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import { AppError } from '@document-translator/logger';
import { AppMetrics, RedactingSpanExporter, injectTraceContext, startTracing } from '../index';
import { runFixture } from './support/run-fixture';
import './support/register-names'; // S8: the fixed span and event names these rows use

// Reviewer red tests (lane j, pre-code round): span and metric carriers the frozen
// suite does not reach. Each row names the naive implementation it catches.

const CENSOR = '[redacted]';

afterEach(() => {
  trace.disable();
  propagation.disable();
  context.disable();
  metricsApi.disable();
});

async function exported(
  fn: (t: ReturnType<TracerProvider['getTracer']>) => void,
  resourceAttrs: Record<string, string> = { 'service.name': 'test-service' },
) {
  const inner = new InMemorySpanExporter();
  const provider = new TracerProvider({
    resource: resourceFromAttributes(resourceAttrs),
    spanProcessors: [new SimpleSpanProcessor({ exporter: new RedactingSpanExporter(inner) })],
  });
  fn(provider.getTracer('review'));
  await provider.forceFlush();
  const spans = inner.getFinishedSpans();
  await provider.shutdown();
  return spans;
}

describe('review: span wrapper value forms', () => {
  // Catches: masking only `typeof value === 'string'`. instrumentation-http's
  // headersToSpanAttributes emits header values as string ARRAYS
  // (http.request.header.<name>: ['...']), e.g. a referer carrying an OAuth token.
  it('masks a query inside a string-array attribute under a non-sensitive key', async () => {
    const [span] = await exported((t) => {
      const s = t.startSpan('op');
      s.setAttribute('http.request.header.referer', ['https://app.test/cb?token=LEAK_ARR&ok=1']);
      s.end();
    });
    // superseded (T2, specs/j-v2.md): `ok=1` kept under `http.request.header.referer` pinned
    // the deny-list shape; a header outside the four allowed is ABSENT, not masked.
    const out = JSON.stringify(span?.attributes);
    expect(out).not.toContain('LEAK_ARR');
    expect(out).not.toContain('ok=1');
    expect(Object.keys(span?.attributes ?? {})).not.toContain('http.request.header.referer');
  });

  it('replaces a string-array attribute under a sensitive key', async () => {
    const [span] = await exported((t) => {
      const s = t.startSpan('op');
      s.setAttribute('http.request.header.authorization', ['Bearer LEAK_ARR_AUTH']);
      s.end();
    });
    expect(JSON.stringify(span?.attributes)).not.toContain('LEAK_ARR_AUTH');
  });

  // Catches: scrubbing event attributes by KEY only. recordException (also called by
  // instrumentation-http's setSpanWithError, utils.js:98-103) copies error.message and the
  // stack, which repeats the message, into exception.message / exception.stacktrace.
  it('masks a query inside exception.message and exception.stacktrace', async () => {
    const [span] = await exported((t) => {
      const s = t.startSpan('op');
      s.recordException(new Error('GET https://upstream.test/v1?api_key=LEAK_EXC&ok=1 failed'));
      s.end();
    });
    const ev = span?.events.find((e) => e.name === 'exception');
    expect(ev).toBeDefined();
    expect(JSON.stringify(ev)).not.toContain('LEAK_EXC');
    // superseded (T5, specs/j-v2.md): `exception.message` containing `ok=1` pinned the message
    // as exported text; a message is exported only for an AppError subclass.
    expect(JSON.stringify(ev)).not.toContain('upstream.test');
    expect(ev?.attributes?.['exception.message']).toBeUndefined();
    // Superseded (J2): `exception.type === 'Error'` pinned a pass-through; exception.type is
    // exported only for an AppError subclass (its registered class name), so a plain Error has none.
    expect(ev?.attributes?.['exception.type']).toBeUndefined();
  });

  // J4 form (superseded: the constructor `super('fixed span failure text')` took a message).
  it('keeps exception.message for an AppError subclass (fixed text), nothing else of it', async () => {
    class FixedSpanError extends AppError {
      static readonly message = 'fixed span failure text';
      readonly code = 'FIXED_SPAN';
    }
    const [span] = await exported((t) => {
      const s = t.startSpan('op');
      s.recordException(new FixedSpanError());
      s.end();
    });
    const ev = span?.events.find((e) => e.name === 'exception');
    expect(ev?.attributes?.['exception.message']).toBe('fixed span failure text');
  });

  // Invariant (spec section 3): every URL/query-shaped string ANYWHERE in the record. Event
  // names are user strings too; AC1's whole-span JSON search would see them.
  it('masks a query inside an event name', async () => {
    const [span] = await exported((t) => {
      const s = t.startSpan('op');
      s.addEvent('redirect to /cb?token=LEAK_EVNAME');
      s.end();
    });
    expect(JSON.stringify(span?.events)).not.toContain('LEAK_EVNAME');
  });

  // Catches: link and resource attributes scrubbed by key but their VALUES not masked.
  it('masks query values in link and resource attributes under non-sensitive keys', async () => {
    const spans = await exported(
      (t) => {
        const linked = t.startSpan('linked');
        linked.end();
        const s = t.startSpan('op', {
          links: [
            { context: linked.spanContext(), attributes: { 'link.url': '/l?password=LEAK_LINKQ' } },
          ],
        });
        s.end();
      },
      {
        'service.name': 'test-service',
        'service.repository': 'https://git.test/r?token=LEAK_RESQ',
      },
    );
    const op = spans.find((s) => s.name === 'op');
    expect(JSON.stringify(op?.links)).not.toContain('LEAK_LINKQ');
    expect(JSON.stringify(op?.resource.attributes)).not.toContain('LEAK_RESQ');
    expect(op?.resource.attributes['service.name']).toBe('test-service');
  });
});

// The durable record is the OTLP payload the collector receives. Every frozen startTracing test
// INJECTS an exporter, so an implementation that wraps only the injected one
// (`opts.exporter ? new RedactingSpanExporter(opts.exporter) : new OTLPTraceExporter(...)`)
// passes them all and ships raw spans in production. This reads the real OTLP/HTTP JSON
// body from a local collector stand-in: the production branch, and the real reader
// (the OTLP serialiser), which also proves the scrubbed copy is still a serialisable span.
// Subprocess: the OTLP/HTTP transport cannot export under jest (see the fixture header).
describe('review: production OTLP path (no injected exporter), read at the collector', () => {
  interface Wire {
    metricsEnabled: boolean;
    traces: string[];
    metrics: string[];
  }
  let wire: Wire;
  beforeAll(() => {
    wire = runFixture<Wire>('otlp-wire.fixture.ts');
  }, 120_000);

  it('spans reach the collector scrubbed when startTracing builds its own exporter', () => {
    const traces = wire.traces.join('\n');
    // non-empty for THIS span, so an exporter that sends nothing cannot pass
    expect(traces).toContain('wire-span');
    expect(traces).toContain('test-service');
    // Superseded (J1): `[redacted]` and `ok=1` (the masked custom attribute `app.target`) pinned
    // the deny-list shape. The attributes are dropped; the span says how many with `redacted.count`.
    expect(traces).not.toContain(CENSOR);
    expect(traces).not.toContain('ok=1');
    expect(traces).toContain('redacted.count');
    expect(traces).not.toMatch(/LEAK_[A-Z_]*WIRE/);
  });

  it('metrics reach the collector with no secret in resource or labels', () => {
    expect(wire.metricsEnabled).toBe(true);
    const metrics = wire.metrics.join('\n');
    expect(metrics).toContain('http_server_requests_total');
    expect(metrics).toContain('test-service');
    expect(metrics).not.toMatch(/LEAK_[A-Z_]*WIRE/);
  });
});

describe('review: metric label VALUES (allow-list is on keys only)', () => {
  // Catches: an allow-list that keeps the `route` KEY but forwards any value. A 404 or a
  // caller that passes req.url instead of the template puts the raw query on the wire.
  it('a route value carrying a query does not export the secret', async () => {
    const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
    const reader = new PeriodicExportingMetricReader({
      exporter,
      exportIntervalMillis: 2 ** 31 - 1,
    });
    const m = new AppMetrics({
      serviceName: 'test-service',
      version: '1.0.0',
      gitSha: 'abc1234',
      env: 'test',
      reader,
      collectHostMetrics: false,
    } as never);
    try {
      m.recordHttpRequest(
        { method: 'GET', route: '/cb?token=LEAK_ROUTE&email=a%40b.co', status_code: '404' },
        0.01,
      );
      await m.forceFlush();
      const json = JSON.stringify(exporter.getMetrics());
      expect(json).toContain('http_server_requests_total');
      expect(json).not.toContain('LEAK_ROUTE');
      expect(json).not.toContain('a%40b.co');
    } finally {
      await m.shutdown();
    }
  }, 30_000);
});

describe('review: trace-context carrier holds trace context only', () => {
  // `_trace` persists in Redis with the job and is shown by Bull Board (spec JR3). The spec
  // fixes its content to traceparent (+ optional tracestate). Catches: injectTraceContext
  // implemented as `propagation.inject(context.active(), carrier)` with whatever global
  // propagator a consumer installed; a baggage propagator then copies user baggage
  // (here an email) into the persisted job data.
  it('does not copy baggage into the carrier even with a baggage propagator installed', () => {
    const handle = startTracing(
      { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' } as NodeJS.ProcessEnv,
      {
        serviceName: 'test-service',
        exporter: new InMemorySpanExporter(),
        flushDelayMs: 10,
      } as never,
    );
    expect(handle).not.toBeNull();
    propagation.setGlobalPropagator(
      new CompositePropagator({
        propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()],
      }),
    );
    const span = trace.getTracer('carrier').startSpan('producer');
    const bag = propagation.createBaggage({ email: { value: 'leak7f3k@example.test' } });
    const ctx = propagation.setBaggage(trace.setSpan(context.active(), span), bag);
    const carrier: Record<string, string> = {};
    context.with(ctx, () => injectTraceContext(carrier));
    span.end();
    expect(carrier.traceparent).toBeDefined();
    expect(Object.keys(carrier).every((k) => k === 'traceparent' || k === 'tracestate')).toBe(true);
    expect(JSON.stringify(carrier)).not.toContain('leak7f3k');
    return handle?.shutdown();
  });
});
