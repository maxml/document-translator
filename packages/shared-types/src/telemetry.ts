import { z } from 'zod';

// Telemetry contract shapes.
// These schemas describe the wire shapes a project emits so a collector can watch it;
// the project never depends on a collector at runtime — it just conforms to these.

// §3.1 — the fixed log-level enum. MUST be closed so a collector can alert on
// `error`/`fatal` rates.
export const LogLevel = z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']);
export type LogLevel = z.infer<typeof LogLevel>;

// §3.1 — one structured JSON log line (one object per line, to stdout/stderr).
export const LogLine = z.object({
  ts: z.string().datetime(), // ISO-8601 UTC
  level: LogLevel,
  service: z.string(), // = service.name (§6)
  env: z.string(), // = deployment.environment (§6)
  version: z.string(), // = release (§6)
  msg: z.string(),
  // When tracing is on, these link a log line to its trace and back (§3.1).
  trace_id: z.string().optional(),
  span_id: z.string().optional(),
  // Present on request-scoped lines.
  http: z
    .object({
      method: z.string(),
      route: z.string(),
      status: z.number().int(),
      duration_ms: z.number(),
    })
    .optional(),
  // Present only on error lines. An error is logged as its class name, an optional code and
  // its stack FRAMES (`file:line:col` per line, no header line); `message` is present only for
  // an allow-listed error class (an `AppError` subclass with a fixed message), because an error
  // message is free text. `type` is the class name (existing consumers read it); `name` is the
  // same name. `cause` / `errors` (not modelled here) repeat this shape.
  err: z
    .object({
      type: z.string(),
      name: z.string().optional(),
      code: z.string().optional(),
      message: z.string().optional(),
      stack: z.string().optional(),
    })
    .optional(),
});
export type LogLine = z.infer<typeof LogLine>;

// §2.1 — the `app_build_info{service,version,git_sha,env} 1` gauge label set.
// A low-cardinality label set whose values carry the release identity (the
// standard "build_info" pattern). `git_sha`, not the mutable version tag, is the
// deploy-correlation key (§6).
export const BuildInfo = z.object({
  service: z.string(),
  version: z.string(),
  git_sha: z.string(),
  env: z.string(),
});
export type BuildInfo = z.infer<typeof BuildInfo>;
