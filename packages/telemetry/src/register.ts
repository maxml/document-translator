import { startTracing, type TracingProviderHandle } from './tracing';

/**
 * Bootstrap preload for opt-in OTLP tracing (telemetry contract §5).
 * Importing this module starts tracing as a **side effect**, so it MUST be the very
 * first import in a service entry point — ahead of the web framework / `http` — so the
 * instrumentations patch those libraries before they are
 * first required (a mistake here silently disables patching). It is a no-op unless
 * the env opts in (see `startTracing`), so a service with no telemetry env vars is
 * unaffected.
 *
 * The service name comes from `SERVICE_NAME` (the deploy plane's explicit source);
 * an entry that wants a literal name calls `startTracing(env, { serviceName })`
 * itself instead. Loading `.env` is the app's concern, not this package's.
 *
 * The handle (or `null`) is exported so the entry can flush buffered spans on
 * shutdown.
 */
export const tracingHandle: TracingProviderHandle | null = startTracing(process.env);
