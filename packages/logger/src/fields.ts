// T3: the closed field-key registry. A log line carries only fields this module lists; each
// listed key has a value policy, and a value that fails its policy is written as `[redacted]`
// (the key is kept, so an operator sees that a field was there and was refused). A key that
// is not listed is written the same way. This is the guarantee for log VALUES: what is not
// allow-listed is never written, whatever shape a secret takes. The deny-list scrub in
// `redaction.ts` stays as the second wall (T6), it is no longer what keeps secrets out.
//
// Nested objects are flattened by key path (`http.route`): the registry lists paths, an
// unlisted object is walked and every leaf under it is judged by its own path (so an
// unlisted leaf reads `[redacted]` and the path to it stays visible).
import { isFixedMessage, type Literals } from './app-error';
import { REDACTED } from './redaction';

/** What a `msg` that is not a registered fixed text is written as (J5). */
export const UNREGISTERED_MESSAGE = 'unregistered message';

/** What a `name` that is not a registered name is written as (W5). */
export const UNREGISTERED_NAME = 'job';

// The names the `name` field may carry: only those an app registered with `defineNames`. The
// registry starts EMPTY: a package never imports a name that a dimension owns (the queue contract
// is removed from a produced project without a queue), so the worker registers its job names.
const registeredNames = new Set<string>();

/** Register fixed names for the `name` field (string literals, as with `defineMessages`). */
export function defineNames<const T extends readonly string[]>(names: Literals<T>): T {
  // Y2: the same literal-only type as the message door; run-time text does not compile
  for (const n of names as unknown as readonly unknown[]) {
    if (typeof n !== 'string' || n.length === 0 || n.length > 64) {
      throw new TypeError('a registered name is a non-empty string of at most 64 characters');
    }
    registeredNames.add(n);
  }
  return names as T;
}

function isRegisteredName(value: unknown): boolean {
  return typeof value === 'string' && registeredNames.has(value);
}

/** A value policy: true when `value` may be written as it is. */
export type ValuePolicy = (value: unknown) => boolean;

// Lane h's TOKEN grammar: a letter, then letters, digits and `_ . : -`, at most 64 characters
// in all, ASCII only, and at most 8 digits in total (a card or phone number does not pass).
const TOKEN = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/;
const MAX_DIGITS = 8;

function digitCount(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 48 && c <= 57) n += 1;
  }
  return n;
}

/** True for a bounded token (lane h grammar, at most 8 digits). */
export function isToken(value: unknown): value is string {
  return typeof value === 'string' && TOKEN.test(value) && digitCount(value) <= MAX_DIGITS;
}

const either =
  (...policies: ValuePolicy[]): ValuePolicy =>
  (v) =>
    policies.some((p) => p(v));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_SMALL_INTEGER = 999_999_999;

const token: ValuePolicy = isToken;
// J5 closed grammars. A non-negative integer of up to 9 digits: a card number, a phone number or
// a pasted key does not fit in it.
const smallInteger: ValuePolicy = (v) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_SMALL_INTEGER;
// `id` is a canonical dashed UUID (any case) or a small integer; never a token.
const id: ValuePolicy = (v) => (typeof v === 'string' && UUID.test(v)) || smallInteger(v);
const number: ValuePolicy = (v) => typeof v === 'number' && Number.isFinite(v);
const scalar: ValuePolicy = (v) => isToken(v) || number(v) || typeof v === 'boolean';
const integer: ValuePolicy = (v) => typeof v === 'number' && Number.isInteger(v);
const iso: ValuePolicy = (v) =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]{8,16}Z$/.test(v);
const hex = (length: number): ValuePolicy => {
  const re = new RegExp(`^[0-9a-f]{${length}}$`);
  return (v) => typeof v === 'string' && re.test(v);
};
const oneOf = (...values: string[]): ValuePolicy => {
  const set = new Set(values);
  return (v) => typeof v === 'string' && set.has(v);
};
// A route TEMPLATE (`/api/files/:key`), or the word `unmatched`: path characters only, no
// query, fragment, userinfo or `=`.
const route: ValuePolicy = (v) =>
  typeof v === 'string' && (v === 'unmatched' || /^\/[A-Za-z0-9_.:*{}/-]{0,199}$/.test(v));
const version: ValuePolicy = (v) =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$/.test(v);
// A header value recorded by T2: printable ASCII, bounded.
const printable = (max: number): ValuePolicy => {
  const re = new RegExp(`^[\\x20-\\x7e]{1,${max}}$`);
  return (v) => typeof v === 'string' && re.test(v);
};
const requestId: ValuePolicy = (v) => typeof v === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(v);
const contentLength: ValuePolicy = (v) =>
  (typeof v === 'string' && /^\d{1,12}$/.test(v)) ||
  (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0);
// A query parameter NAME (T1): the set of names is recorded, never a value.
const paramName: ValuePolicy = (v) => typeof v === 'string' && /^[A-Za-z0-9_.[\]-]{1,64}$/.test(v);
// A stack written as frames only: every line is `file:line:col`.
const frames: ValuePolicy = (v) =>
  typeof v === 'string' &&
  v.length <= 8192 &&
  v.split('\n').every((l) => l.length > 0 && l.length <= 400 && /^[^\s()?#=@]+:\d+:\d+$/.test(l));

/** The registry: field key path -> value policy. This module is the one place that lists them. */
export const FIELD_REGISTRY: Readonly<Record<string, ValuePolicy>> = Object.freeze({
  // the section 3.1 envelope
  ts: iso,
  level: oneOf('trace', 'debug', 'info', 'warn', 'error', 'fatal'),
  service: token,
  env: token,
  version,
  // J5: `msg` is judged by `applyFieldPolicy`: a registered fixed text or `unregistered message`
  // (it is never `[redacted]`: the line keeps a readable message). The policy here is the same test.
  msg: isFixedMessage,
  trace_id: hex(32),
  span_id: hex(16),
  // what the apps write
  port: number,
  signal: token,
  // W5: `name` (a job name) is closed like `msg`: a registered name, else `job` (see applyFieldPolicy)
  name: isRegisteredName,
  id,
  reqId: either(requestId, token),
  responseTime: number,
  // Generic scalar fields a caller commonly logs. Each takes a bounded token, a finite number or a
  // boolean and nothing else (never free text). They are listed because the frozen suite
  // (redaction.test.ts RESTRAINT_CASES) pins that a key whose name merely contains a sensitive
  // word (`tokenCount`, `passwordless`, `maxTokens`, `emailVerified`) is not treated as sensitive.
  author: scalar,
  tokenCount: smallInteger, // J5: a number only (a token string is a pasted key)
  passwordless: scalar,
  maxTokens: smallInteger,
  emailVerified: scalar,
  requestId: either(requestId, token),
  route: either(route, token),
  status: scalar,
  // the section 3.1 `http` object of a request-scoped line, and the Fastify request/response
  // serializers (T1/T2: route template, method, status, duration, parameter NAMES, four headers)
  'http.method': oneOf(
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
    'TRACE',
    'CONNECT',
  ),
  'http.route': route,
  'http.status': integer,
  'http.duration_ms': number,
  'http.query_names': paramName,
  'req.method': oneOf(
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
    'TRACE',
    'CONNECT',
  ),
  'req.route': route,
  'req.query_names': paramName,
  'req.user_agent': printable(256),
  'req.content_type': printable(256),
  'req.content_length': contentLength,
  'req.request_id': requestId,
  'res.statusCode': integer,
  // errors (T5): name, code, frames; message only for an allow-listed class
  'err.name': token,
  'err.code': token,
  'err.stack': frames,
  'err.type': token,
  // the fixed text of an allow-listed AppError subclass (app-error.ts), no other message
  'err.message': isFixedMessage,
});

/**
 * Container paths that are walked again as another path: a cause or an AggregateError member
 * is an error under the same rule, recursively.
 */
const ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'err.cause': 'err',
  'err.errors': 'err',
  error: 'err',
  'error.cause': 'err',
  'error.errors': 'err',
});

const MAX_KEY = 128;
const MAX_FIELD_DEPTH = 8;

function isPlainContainer(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function walk(value: unknown, path: string, depth: number): unknown {
  const key = ALIASES[path] ?? path;
  const policy = FIELD_REGISTRY[key];
  if (policy !== undefined) {
    // a registered leaf: an array holds many values of the same field, each judged alone
    if (Array.isArray(value)) return value.map((item) => (policy(item) ? item : REDACTED));
    return policy(value) ? value : REDACTED;
  }
  if (depth >= MAX_FIELD_DEPTH) return REDACTED;
  if (Array.isArray(value)) return value.map((item) => walk(item, path, depth + 1));
  if (isPlainContainer(value)) {
    const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [k, v] of Object.entries(value)) {
      const safeKey = k.length > MAX_KEY ? k.slice(0, MAX_KEY) : k;
      Object.defineProperty(out, safeKey, {
        value: walk(v, `${key}.${safeKey}`, depth + 1),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  // an unlisted leaf: written as the censor. `null` carries no value, so it stays.
  return value === null ? null : REDACTED;
}

/**
 * Apply the registry to a parsed log line (the top-level keys are the paths' first segment).
 * Returns a new object; a key that is not listed, or a value that fails its policy, reads
 * `[redacted]`.
 */
export function applyFieldPolicy(line: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const [k, v] of Object.entries(line)) {
    const safeKey = k.length > MAX_KEY ? k.slice(0, MAX_KEY) : k;
    Object.defineProperty(out, safeKey, {
      value:
        safeKey === 'msg'
          ? isFixedMessage(v)
            ? v
            : UNREGISTERED_MESSAGE
          : safeKey === 'name'
            ? isRegisteredName(v)
              ? v
              : UNREGISTERED_NAME
            : walk(v, safeKey, 0),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}
