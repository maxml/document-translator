import { context, propagation, trace, type ProxyTracerProvider } from '@opentelemetry/api';
import { InMemorySpanExporter, TracerProvider } from '@opentelemetry/sdk-trace';
import { startTracing } from '../index';
import './support/register-names'; // S8: 'after-restart' is a registered span name

// Moved from apps/api/src/tracing/__tests__/tracing.test.ts (AC5): the opt-in
// guarantee (no endpoint -> null, global provider untouched) is retained, with a
// neutral service name instead of the product literal (AC6).

afterEach(() => {
  trace.disable();
  propagation.disable();
  context.disable();
});

describe('startTracing (opt-in)', () => {
  it('is a no-op when OTEL_EXPORTER_OTLP_ENDPOINT is unset', () => {
    const before = trace.getTracerProvider();
    const handle = startTracing({} as NodeJS.ProcessEnv, { serviceName: 'test-service' } as never);
    expect(handle).toBeNull();
    expect(trace.getTracerProvider()).toBe(before);
    expect(trace.getActiveSpan()).toBeUndefined();
  });

  it('is a no-op without a service name too, when it would not start (existing test stays green)', () => {
    expect(startTracing({} as NodeJS.ProcessEnv)).toBeNull();
  });

  it('treats a blank/whitespace endpoint as unset', () => {
    expect(
      startTracing(
        { OTEL_EXPORTER_OTLP_ENDPOINT: '   ' } as NodeJS.ProcessEnv,
        {
          serviceName: 'test-service',
        } as never,
      ),
    ).toBeNull();
  });

  it.each(['false', '0', 'off', 'no', 'FALSE'])(
    'stays off when OTEL_TRACES_ENABLED=%s, even with an endpoint set',
    (toggle) => {
      const before = trace.getTracerProvider();
      const handle = startTracing(
        {
          OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector.example:4318',
          OTEL_TRACES_ENABLED: toggle,
        } as unknown as NodeJS.ProcessEnv,
        { serviceName: 'test-service' } as never,
      );
      expect(handle).toBeNull();
      expect(trace.getTracerProvider()).toBe(before);
    },
  );

  it('starts when an endpoint is set: registers the provider and shuts down cleanly', async () => {
    const exporter = new InMemorySpanExporter();
    const handle = startTracing(
      { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' } as NodeJS.ProcessEnv,
      { serviceName: 'test-service', exporter, flushDelayMs: 10 } as never,
    );
    expect(handle).not.toBeNull();
    try {
      // The global is a ProxyTracerProvider whose own identity says nothing about what
      // it delegates to: assert the delegate is the provider the handle returned.
      expect((trace.getTracerProvider() as ProxyTracerProvider).getDelegate()).toBe(
        handle?.tracerProvider,
      );
    } finally {
      await handle?.tracerProvider.forceFlush();
      await handle?.shutdown();
    }
  }, 30_000);

  it('takes the globals over from an earlier registration: spans go to the new provider', async () => {
    const stale = new TracerProvider();
    trace.setGlobalTracerProvider(stale);
    expect((trace.getTracerProvider() as ProxyTracerProvider).getDelegate()).toBe(stale);
    const exporter = new InMemorySpanExporter();
    const handle = startTracing(
      { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9' } as NodeJS.ProcessEnv,
      { serviceName: 'test-service', exporter, flushDelayMs: 10 } as never,
    );
    expect(handle).not.toBeNull();
    try {
      expect((trace.getTracerProvider() as ProxyTracerProvider).getDelegate()).toBe(
        handle?.tracerProvider,
      );
      trace.getTracer('globals-reset').startSpan('after-restart').end();
      await handle?.tracerProvider.forceFlush();
      expect(exporter.getFinishedSpans().map((s) => s.name)).toContain('after-restart');
    } finally {
      await handle?.shutdown();
    }
  }, 30_000);

  it('returns a handle even when called with only an injected exporter and the env name', async () => {
    const exporter = new InMemorySpanExporter();
    const handle = startTracing(
      {
        OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:9',
        SERVICE_NAME: 'from-env-service',
      } as unknown as NodeJS.ProcessEnv,
      { exporter, flushDelayMs: 10 } as never,
    );
    expect(handle).not.toBeNull();
    await handle?.tracerProvider.forceFlush();
    await handle?.shutdown();
  }, 30_000);
});
