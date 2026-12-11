import { context, propagation, trace } from '@opentelemetry/api';
import { InMemorySpanExporter } from '@opentelemetry/sdk-trace';
import { extractTraceContext, injectTraceContext, startTracing } from '../index';
import { runFixture, type DumpedSpan } from './support/run-fixture';

// AC8 propagation. HTTP half runs in a real node process (instrumentation does not
// patch under jest, see support/run-fixture.ts). Broker half: the carrier-agnostic
// helpers over a plain string map named like AMQP headers.

describe('HTTP propagation (AC8)', () => {
  interface Result {
    spans: DumpedSpan[];
    echoedTraceparent?: string;
    traceId: string;
    parentSpanId: string;
  }
  let result: Result;
  beforeAll(() => {
    result = runFixture<Result>('propagation-app.fixture.ts');
  }, 120_000);

  it('an inbound request with traceparent yields a server span in the same trace, child of the caller span', () => {
    // Superseded (J1): `url.path === '/up'` located the span; url.path is not exported. The
    // server span of the inbound request is the one in the caller's trace.
    const server = result.spans.find((s) => s.kind === 1 && s.parentSpanId === result.parentSpanId);
    expect(server).toBeDefined();
    expect(server?.traceId).toBe(result.traceId);
    expect(server?.parentSpanId).toBe(result.parentSpanId);
  });

  it('an outbound call made inside the request carries a traceparent of that trace, from the client span', () => {
    const [version, traceId, spanId] = (result.echoedTraceparent ?? '').split('-');
    expect(version).toBe('00');
    expect(traceId).toBe(result.traceId);
    const client = result.spans.find((s) => s.kind === 2 && s.traceId === result.traceId);
    expect(client).toBeDefined();
    expect(spanId).toBe(client?.spanId);
  });
});

describe('carrier-agnostic trace context (AC8 broker, AMQP-header-shaped map)', () => {
  const exporter = new InMemorySpanExporter();
  let handle: ReturnType<typeof startTracing>;

  beforeEach(() => {
    handle = startTracing(
      { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' } as NodeJS.ProcessEnv,
      { serviceName: 'test-service', exporter, flushDelayMs: 10 } as never,
    );
  });
  afterEach(async () => {
    await handle?.tracerProvider.forceFlush();
    await handle?.shutdown();
    trace.disable();
    propagation.disable();
    context.disable();
  });

  it('round-trips: the span made from the extracted context is a child of the injecting span', () => {
    const tracer = trace.getTracer('carrier');
    const carrier: Record<string, string> = {};
    const producer = tracer.startSpan('producer');
    context.with(trace.setSpan(context.active(), producer), () => injectTraceContext(carrier));
    expect(carrier.traceparent).toBe(
      `00-${producer.spanContext().traceId}-${producer.spanContext().spanId}-01`,
    );
    for (const key of Object.keys(carrier)) {
      expect(['traceparent', 'tracestate']).toContain(key);
    }

    const consumer = tracer.startSpan('consumer', {}, extractTraceContext(carrier));
    expect(consumer.spanContext().traceId).toBe(producer.spanContext().traceId);
    expect((consumer as unknown as DumpedSpanLike).parentSpanContext?.spanId).toBe(
      producer.spanContext().spanId,
    );
    consumer.end();
    producer.end();
  });

  it('injects nothing when no span is active', () => {
    const carrier: Record<string, string> = {};
    injectTraceContext(carrier);
    expect(carrier).toEqual({});
  });

  it.each([
    ['garbage', { traceparent: 'garbage' }],
    ['wrong version/length', { traceparent: '00-zz-yy-01' }],
    ['all-zero ids', { traceparent: '00-00000000000000000000000000000000-0000000000000000-01' }],
    ['empty map', {}],
  ])('a malformed carrier (%s) does not throw and yields a fresh root trace', (_n, carrier) => {
    const tracer = trace.getTracer('carrier');
    let span: ReturnType<typeof tracer.startSpan> | undefined;
    expect(() => {
      span = tracer.startSpan(
        'consumer',
        {},
        extractTraceContext(carrier as Record<string, string>),
      );
    }).not.toThrow();
    expect((span as unknown as DumpedSpanLike).parentSpanContext).toBeUndefined();
    expect(span?.spanContext().traceId).toMatch(/^[0-9a-f]{32}$/);
    span?.end();
  });

  it('is inert without an endpoint: tracing not started, nothing is injected', async () => {
    await handle?.shutdown();
    trace.disable();
    propagation.disable();
    context.disable();
    handle = startTracing({} as NodeJS.ProcessEnv);
    expect(handle).toBeNull();
    const carrier: Record<string, string> = {};
    injectTraceContext(carrier);
    expect(carrier).toEqual({});
  });
});

interface DumpedSpanLike {
  parentSpanContext?: { spanId: string };
}
