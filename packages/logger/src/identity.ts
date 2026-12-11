/**
 * The one service-name resolver, used by the logger, tracing and metrics. The name
 * is the explicit `name` parameter or, as the deploy plane's source, `SERVICE_NAME`.
 * There is no default literal: when neither is usable this throws, so a service
 * can never start under a made-up identity.
 */
export function resolveServiceName(name?: string, env: NodeJS.ProcessEnv = process.env): string {
  const explicit = name?.trim();
  if (explicit) return explicit;
  const fromEnv = env.SERVICE_NAME?.trim();
  if (fromEnv) return fromEnv;
  throw new Error(
    'service name is required: pass `name`/`serviceName` or set SERVICE_NAME (there is no default)',
  );
}

/**
 * The name an app passes to every signal it starts (logger, tracing, metrics): the
 * deploy plane's `SERVICE_NAME` when injected, else the app's own `fallback` literal.
 * An app calls this once with the same literal, so logs, spans and metrics name the
 * same service whichever source is set. It goes through {@link resolveServiceName},
 * so the blank-is-absent rule is the same one.
 */
export function appServiceName(fallback: string, env: NodeJS.ProcessEnv = process.env): string {
  return resolveServiceName(env.SERVICE_NAME?.trim() ? undefined : fallback, env);
}
