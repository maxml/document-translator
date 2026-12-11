import { isSpanContextValid, trace } from '@opentelemetry/api';
import pino from 'pino';
import { appErrorText, defineMessages } from './app-error';
import { convertErrors, serializeError } from './errors';
import { applyFieldPolicy } from './fields';
import { serializeRequest, serializeResponse } from './http';
import { resolveServiceName } from './identity';
import { REDACTED, redactValue } from './redaction';

/**
 * The logger instance type. Re-exported so consumers can type a logger slot
 * (e.g. a framework's logger option) without importing `pino` directly.
 */
export type AppLogger = pino.Logger;

// A pino-based structured logger that emits the telemetry §3.1 log-line
// shape — one JSON object per line to stdout — so a collector can tail it.
// The project never depends on a collector at
// runtime; it just conforms to the wire shape. The emitted keys are:
//   ts       ISO-8601 UTC timestamp
//   level    the pino level LABEL (trace|debug|info|warn|error|fatal) — matches
//            the shared-types LogLevel enum, not a numeric level
//   service  = service.name (§6)
//   env      = deployment.environment (§6)
//   version  = release (§6)
//   msg      the log message
// A `mixin` auto-stamps trace_id / span_id from the active OpenTelemetry span
// when tracing is on (§5); http / err are passed through when provided.

/**
 * Options for {@link createLogger}. All optional: the identity fields default
 * from the environment so a deployed service needs no code change (the deploy
 * plane injects `APP_VERSION`/`NODE_ENV`; see §6 labeling).
 */
export interface LoggerOptions {
  /**
   * Service name (= OTel `service.name`, §6) — becomes the `service` field on
   * every line. Falls back to `SERVICE_NAME`; with neither, construction throws
   * (the name is required, there is no default).
   */
  name?: string;
  /** Minimum level to emit. Defaults to the `LOG_LEVEL` env var, then `info`. */
  level?: pino.LevelWithSilent;
  /**
   * Extra pino options merged last — an escape hatch for advanced callers.
   * Anything set here overrides the contract defaults, except the final-line
   * scrub: a caller `hooks.streamWrite` runs BEFORE it, and `redact`/`formatters`
   * replacements cannot switch it off.
   */
  pino?: pino.LoggerOptions;
}

// A cheap first pass kept only as an extra: pino's `redact` reaches depth 0 and 1.
// The guarantee is the final-line scrub in `hooks.streamWrite` (see
// `buildLoggerOptions`), which covers every key of `SENSITIVE_KEYS` at any depth
// and every carrier (serializers, bindings, child formatters, `err` own props).
const REDACT_PATHS = [
  'authorization',
  'password',
  'token',
  'cookie',
  '["set-cookie"]',
  '*.authorization',
  '*.password',
  '*.token',
  '*.cookie',
  '*["set-cookie"]',
];

const REDACT_CENSOR = REDACTED;

function errorSerializer(value: unknown): unknown {
  return value instanceof Error ? serializeError(value) : value;
}

function resolveEnv(): string {
  return process.env.NODE_ENV ?? 'development';
}

function resolveVersion(): string {
  // Mirror the /healthz version fallback (see apps/api health.controller.ts):
  // the deploy plane injects APP_VERSION (§6); fall back so `version` is always
  // a non-empty string, which the LogLine schema requires.
  return process.env.APP_VERSION ?? process.env.npm_package_version ?? '0.0.1';
}

/**
 * Build the pino options that emit the §3.1 shape. Exposed for callers that want
 * to construct a pino instance themselves (e.g. hand it to a framework's logger
 * slot) while keeping the exact same contract-conforming configuration.
 */
export function buildLoggerOptions(options: LoggerOptions = {}): pino.LoggerOptions {
  // service/env/version ride on every line via `base`, resolved once here. Using
  // `base` (not `mixin`) replaces pino's default pid/hostname pair — neither of
  // which is part of the contract shape — with the three identity fields.
  const base = {
    service: resolveServiceName(options.name),
    env: resolveEnv(),
    version: resolveVersion(),
  };

  // The caller's overrides, minus the two settings the scrub must own: `hooks` is
  // composed (the caller's streamWrite runs first), `formatters` is merged over ours
  // so a `formatters: {}` replacement keeps the level label.
  const {
    hooks: callerHooks,
    formatters: callerFormatters,
    serializers: callerSerializers,
    ...callerPino
  } = options.pino ?? {};

  return {
    level: options.level ?? (process.env.LOG_LEVEL as pino.LevelWithSilent | undefined) ?? 'info',
    // The message lands under `msg` (§3.1). This is pino's default too, but set
    // explicitly so the contract key is pinned regardless of pino's defaults.
    messageKey: 'msg',
    // Emit `,"ts":"<ISO-8601 UTC>"` in place of pino's default epoch `time`.
    timestamp: () => `,"ts":"${new Date().toISOString()}"`,
    // Emit the level LABEL (`"info"`) rather than a number — the label set
    // trace|debug|info|warn|error|fatal already matches the LogLevel enum (§3.1).
    formatters: {
      level: (label) => ({ level: label }),
      // T5: an Error under any key, at any depth, is written as {type, name, code, stack}
      // (message only for an allow-listed class) before pino serialises the record.
      log: (record) => convertErrors(record) as Record<string, unknown>,
      ...callerFormatters,
    },
    // T5: the `err` key (pino's default serializer would write the message and every own
    // property). Installed over the caller's serializers: they cannot bring the message back.
    // T1/T2: `req` / `res` are written as route template, method, parameter names and four
    // headers (never the URL), the status code only. Fastify merges these over its own.
    serializers: {
      ...callerSerializers,
      err: errorSerializer,
      req: serializeRequest,
      res: serializeResponse,
    },
    base,
    // Per-line trace correlation (§3.1, §5): stamps `trace_id`/`span_id` when an
    // OpenTelemetry span is active. Runs on every record, so it stays cheap and
    // never throws; a no-op when tracing is off (there is no active span).
    mixin: traceContextMixin,
    redact: { paths: REDACT_PATHS, censor: REDACT_CENSOR },
    ...callerPino,
    // The final-line scrub. Installed AFTER the caller's options are spread, so no
    // `options.pino` value can remove it.
    hooks: {
      ...callerHooks,
      logMethod: errorMessageHook(callerHooks?.logMethod),
      streamWrite: scrubbingStreamWrite(base, callerHooks?.streamWrite),
    },
  };
}

// The texts the logger itself (and the Fastify request logger fed this logger) write. `error` is
// the `msg` of a `logger.error(err)` whose error is not an AppError.
defineMessages([
  'error',
  'log line dropped: unscrubbable',
  'incoming request',
  'request completed',
  'request errored',
  'request aborted',
] as const);

type LogMethodHook = NonNullable<NonNullable<pino.LoggerOptions['hooks']>['logMethod']>;

/**
 * J5: `logger.error(err)` (an Error as the only argument) makes pino write the error's message
 * as `msg`. That text is free; here it becomes the AppError's static text, or `error`. The error
 * itself still goes through the `err` serializer ({type, name, code, frames}).
 */
function errorMessageHook(callerHook?: LogMethodHook): LogMethodHook {
  return function (this: pino.Logger, args, method, level) {
    let next = args;
    const [first] = args;
    if (first instanceof Error && args.length === 1) {
      next = [{ err: first }, appErrorText(first) ?? 'error'] as unknown as typeof args;
    }
    if (callerHook) callerHook.call(this, next, method, level);
    else method.apply(this, next);
  };
}

/**
 * The `hooks.streamWrite` hook: pino calls it with the FINAL serialised line just
 * before `stream.write` (pino lib/proto.js), i.e. after serializers, bindings, child
 * formatters and `err` own properties. It parses the line, scrubs every value with
 * `redactValue` (sensitive keys at any depth, `name=value` pairs in strings, JSON
 * carried in strings) and re-serialises. Fails closed: a line that cannot be parsed
 * or scrubbed (or a caller hook that throws) is replaced by a fixed error line that
 * carries the service identity and none of the original content.
 */
function scrubbingStreamWrite(
  base: { service: string; env: string; version: string },
  callerHook?: (s: string) => string,
): (s: string) => string {
  return (line: string): string => {
    try {
      const prepared = callerHook ? callerHook(line) : line;
      const parsed: unknown = JSON.parse(prepared);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('log line is not an object');
      }
      // T3: only registry fields are written, each under its value policy; then the
      // deny-list scrub runs over what is left as the second wall (T6).
      const allowed = applyFieldPolicy(parsed as Record<string, unknown>);
      return `${JSON.stringify(redactValue(allowed))}\n`;
    } catch {
      return `${JSON.stringify({
        level: 'error',
        ts: new Date().toISOString(),
        ...base,
        msg: 'log line dropped: unscrubbable',
      })}\n`;
    }
  };
}

/**
 * Pino `mixin` that links a log line to its trace (§3.1). When an OpenTelemetry
 * span is active it returns `{ trace_id, span_id }` from the span context;
 * otherwise `{}`, adding nothing. This reads only `@opentelemetry/api`, whose
 * global tracer is a no-op until the app's `tracing/` bootstrap starts it — so
 * when tracing is off there is never an active span and the log line is
 * unchanged. `isSpanContextValid` guards against a non-recording / invalid
 * context (all-zero ids), which would otherwise write meaningless `00000…` ids
 * that link to no real trace.
 */
function traceContextMixin(): { trace_id: string; span_id: string } | Record<string, never> {
  const span = trace.getActiveSpan();
  if (!span) {
    return {};
  }
  const spanContext = span.spanContext();
  if (!isSpanContextValid(spanContext)) {
    return {};
  }
  return { trace_id: spanContext.traceId, span_id: spanContext.spanId };
}

/**
 * Create a pino logger that emits the telemetry §3.1 structured-log shape,
 * one JSON object per line. Writes to stdout by default; pass `destination` (any
 * object with a `write(msg)` method) to capture output — used by tests.
 */
export function createLogger(
  options: LoggerOptions = {},
  destination?: pino.DestinationStream,
): pino.Logger {
  const opts = buildLoggerOptions(options);
  return destination ? pino(opts, destination) : pino(opts);
}
