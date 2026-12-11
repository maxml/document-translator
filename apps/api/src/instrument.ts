import 'dotenv/config';
import { startTracing, type TracingProviderHandle } from '@document-translator/telemetry';
import { SERVICE_NAME } from './service-name';

/**
 * Bootstrap preload for opt-in OTLP tracing (telemetry contract §5).
 * Importing this module starts tracing as a **side effect**, so it MUST be the very
 * first import in the entry point (`src/index.ts`) — ahead of the web framework / `http` — so the
 * instrumentations patch those libraries before
 * they are first required. It is a no-op unless the env opts in (see
 * `startTracing`), so a project with no telemetry env vars is unaffected.
 *
 * `dotenv/config` runs first so a developer who enables traces locally through
 * `.env` is honored on this early path; `src/config` loads dotenv again later, which
 * is a no-op — dotenv never overrides an already-set variable. (Loading `.env` is
 * the app's concern, so it lives here and not in the telemetry package. `SERVICE_NAME`
 * is read below, after dotenv has run: `./service-name` is evaluated after the
 * `dotenv/config` import above.)
 *
 * The handle (or `null`) is exported so the entry can flush buffered spans on
 * shutdown.
 */
export const tracingHandle: TracingProviderHandle | null = startTracing(process.env, {
  serviceName: SERVICE_NAME,
});
