import { context, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { W3CTraceContextPropagator } from '@opentelemetry/core';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { registerInstrumentations } from '@opentelemetry/instrumentation';
import FastifyOtelInstrumentation from '@fastify/otel';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { NestInstrumentation } from '@opentelemetry/instrumentation-nestjs-core';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
  TracerProvider,
  type SpanExporter,
} from '@opentelemetry/sdk-trace';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { redactValue } from '@document-translator/logger';
import { buildInfoFromEnv, otlpExporterHeaders, otlpSignalUrl } from './otlp';
import { RedactingSpanExporter } from './redacting-exporter';
import { watchFastifyRoutes } from './routes';

/**
 * The opt-in OTLP-push tracing bootstrap — telemetry contract §5.
 *
 * Instruments incoming HTTP, Fastify routes and NestJS handlers and exports spans
 * over OTLP/HTTP to the same host collector the metrics push targets (§2/§5), with
 * the same bearer scheme (the helpers in `./otlp` are shared). It:
 *
 * - builds a `TracerProvider` with the §6 resource identity (one identity, every
 *   signal — the same `buildInfoFromEnv` the metrics use),
 * - hands the span processor ONLY a {@link RedactingSpanExporter}: the exporter is
 *   wrapped here, whether injected or built, so no caller can register an
 *   unwrapped one and no span leaves the process unscrubbed,
 * - samples parent-based off a `TraceIdRatioBasedSampler` (§5, §8: don't export
 *   100% in prod) whose ratio comes from `OTEL_TRACES_SAMPLER_ARG`,
 * - propagates W3C `traceparent` (§5) so `trace_id` links logs (§3.1) and crashes
 *   (§4), and installs an AsyncLocalStorage context manager so the active span
 *   survives async request handling — which is what lets the logger trace mixin
 *   (`@document-translator/logger`) stamp `trace_id`/`span_id` per line.
 *
 * **Opt-in / additive.** It starts ONLY when `OTEL_EXPORTER_OTLP_ENDPOINT` is set
 * (and `OTEL_TRACES_ENABLED` has not turned it off); otherwise it is a no-op
 * returning `null` — the guarantee that a project with no telemetry env vars runs
 * exactly as today (no exporter, no patched libraries, no runtime dependency on
 * a collector). It must run BEFORE the instrumented libraries are imported, so a service
 * entry loads `@document-translator/telemetry/register` (or calls this) as its very
 * first import.
 */

/** Default sampling ratio in production (§5: 10–20% in prod). Non-prod defaults
 * to 1.0 — full traces are cheap and useful while developing. */
const DEFAULT_PROD_SAMPLE_RATIO = 0.1;

export interface TracingProviderHandle {
  tracerProvider: TracerProvider;
  /** Flush and stop the exporter — call on shutdown so buffered spans are sent. */
  shutdown: () => Promise<void>;
}

export interface StartTracingOptions {
  /**
   * The service name (`service.name`). Required when tracing would start, unless
   * `SERVICE_NAME` is set in the env; there is no default.
   */
  serviceName?: string;
  /**
   * Replace the OTLP/HTTP span exporter (tests read what was actually exported).
   * It is still wrapped in the redacting exporter.
   */
  exporter?: SpanExporter;
  /** Batch flush delay in ms (the SDK default is 5000); tests pass a small one. */
  flushDelayMs?: number;
}

export function startTracing(
  env: NodeJS.ProcessEnv = process.env,
  options: StartTracingOptions = {},
): TracingProviderHandle | null {
  // Opt-OUT: a dedicated toggle to disable traces while leaving metrics on, for a
  // host that pushes metrics but does not (yet) want span volume.
  const toggle = env.OTEL_TRACES_ENABLED?.trim().toLowerCase();
  if (toggle === 'false' || toggle === '0' || toggle === 'off' || toggle === 'no') {
    return null;
  }

  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  if (!endpoint) {
    return null;
  }

  // The service name is required once tracing would start. Resolved OUTSIDE the
  // try below: a missing name is a startup error, not a "continue untraced" case.
  const info = buildInfoFromEnv(env, options.serviceName);

  try {
    // §6 — one identity, every signal. Mirrors the metrics resource: the stable
    // semantic-convention keys for name/version, and the contract's literal
    // `deployment.environment` / `git.sha` keys.
    const resource = resourceFromAttributes({
      [ATTR_SERVICE_NAME]: info.service,
      [ATTR_SERVICE_VERSION]: info.version,
      'deployment.environment': info.env,
      'git.sha': info.git_sha,
    });

    // An injected exporter (tests read what was exported) stays owned by the caller:
    // shutting tracing down flushes it but does not stop it, so one exporter can be
    // handed to successive startTracing calls. It is wrapped like the built one.
    const inner = options.exporter
      ? borrowed(options.exporter)
      : new OTLPTraceExporter({
          url: otlpSignalUrl(endpoint, '/v1/traces'),
          headers: otlpExporterHeaders(env),
        });
    const exporter = new RedactingSpanExporter(inner);

    const sampler = new ParentBasedSampler({
      // Honor an upstream (propagated) sampling decision; for a root span, sample
      // at the configured ratio.
      root: new TraceIdRatioBasedSampler(samplingRatio(env)),
    });

    const tracerProvider = new TracerProvider({
      resource,
      sampler,
      spanProcessors: [
        new BatchSpanProcessor(
          options.flushDelayMs === undefined
            ? { exporter }
            : { exporter, scheduledDelayMillis: options.flushDelayMs },
        ),
      ],
    });

    // Register globally BEFORE the app builds. The AsyncLocalStorage context
    // manager is what carries the active span across the request's async
    // boundaries, so `trace.getActiveSpan()` (used by the logger mixin and by any
    // child span) resolves to the in-flight request's span.
    //
    // Starting means taking the globals: an earlier registration (a previous start in
    // this process, or one a test left behind) would make the `set*` calls below fail
    // silently and leave the new provider unregistered, so clear them first.
    trace.disable();
    propagation.disable();
    context.disable();
    const contextManager = new AsyncLocalStorageContextManager();
    contextManager.enable();
    context.setGlobalContextManager(contextManager);
    // W3C `traceparent` in/out (§5), so a trace spans web -> api -> downstream.
    propagation.setGlobalPropagator(new W3CTraceContextPropagator());
    trace.setGlobalTracerProvider(tracerProvider);

    // Routes: the framework adapters (Nest and plain Fastify, both on Fastify) register their route
    // templates from the router as the app is built; `http.route` is exported only for those.
    watchFastifyRoutes();

    // Auto-instrument the request path: incoming/outgoing HTTP, Fastify routes
    // (route TEMPLATE on the span) and NestJS controllers/handlers. Prisma uses its
    // own query engine (not node `pg`), so it is omitted; the resource/propagation
    // above let more be turned on later without re-instrumenting (§5).
    const unregisterInstrumentations = registerInstrumentations({
      tracerProvider,
      instrumentations: [
        // Every outgoing request gets its own client span (and its own `traceparent`
        // minted from it): no request is skipped because of a header it carries.
        new HttpInstrumentation(),
        // `registerOnInitialization` hooks every Fastify instance as it is built (the Nest
        // adapter's included), so no `app.register(plugin())` call is needed in the apps.
        // Lifecycle-hook spans are off: only the request and request-handler spans are exported.
        new FastifyOtelInstrumentation({ registerOnInitialization: true, instrumentHooks: false }),
        new NestInstrumentation(),
      ],
    });

    return {
      tracerProvider,
      shutdown: async () => {
        unregisterInstrumentations();
        await tracerProvider.shutdown();
        contextManager.disable();
      },
    };
  } catch (err) {
    // Tracing is additive and non-invasive: a misconfigured exporter or a patching
    // failure must never stop the service. Say so and carry on untraced (the OTel API
    // globals stay at their no-op defaults). The message passes the same scrub as
    // every other signal.
    // eslint-disable-next-line no-console
    console.warn(
      'tracing: failed to start OTLP tracing; continuing without tracing',
      redactValue(err instanceof Error ? err.message : String(err)),
    );
    return null;
  }
}

// The exporter, minus ownership of its lifetime: `shutdown` flushes instead of stopping.
function borrowed(exporter: SpanExporter): SpanExporter {
  return {
    export: (spans, resultCallback) => exporter.export(spans, resultCallback),
    // Forward flush too: without it a borrowed exporter that buffers would be
    // stranded on `provider.forceFlush()`, defeating the wrapper's own forwarding.
    forceFlush: () => exporter.forceFlush?.() ?? Promise.resolve(),
    shutdown: () => exporter.forceFlush?.() ?? Promise.resolve(),
  };
}

/**
 * The sampling ratio (§5, §8). `OTEL_TRACES_SAMPLER_ARG` (the standard OTel env)
 * overrides; otherwise 10% in production and 100% elsewhere. Out-of-range or
 * unparseable values fall back to the default rather than sampling nothing.
 */
function samplingRatio(env: NodeJS.ProcessEnv): number {
  const fallback = env.NODE_ENV === 'production' ? DEFAULT_PROD_SAMPLE_RATIO : 1;
  const raw = env.OTEL_TRACES_SAMPLER_ARG?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : fallback;
}
