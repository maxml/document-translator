// The one sensitive-key list and the scrubbers built on it. Every signal that
// leaves the process (log lines in this package, spans and metric labels in
// `@document-translator/telemetry`) is scrubbed through these functions, so there is
// exactly one list and one matching rule. See packages/telemetry/README.md.

/** The value that replaces a sensitive value. */
export const REDACTED = '[redacted]';

/**
 * Whole-key members of the sensitive list. Matching is case-insensitive on a
 * normalised key (lower-case, `-` and `_` removed), so `apiKey`, `api_key` and
 * `Api-Key` are all the same member.
 */
export const SENSITIVE_KEYS: readonly string[] = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'password',
  'passwd',
  'secret',
  'client_secret',
  'token',
  'access_token',
  'refresh_token',
  'id_token',
  'api_key',
  'apikey',
  'x-api-key',
  'private_key',
  'session',
  'sessionid',
  'email',
  'phone',
  'phone_number',
];

/** Suffix rule on the normalised key, at any depth: `csrfToken`, `dbPassword`, ... */
const SENSITIVE_SUFFIXES: readonly string[] = [
  'token',
  'secret',
  'password',
  'apikey',
  'privatekey',
  'signature', // X-Amz-Signature, X-Goog-Signature, ...
];

const MAX_DEPTH = 64;

/**
 * T6: the longest string any scrubber looks at. Every string is cut to this length
 * BEFORE any regex or scan runs, so no scan has more than `MAX_STRING` characters to
 * chew on whatever the input, and a secret after the limit is never written at all.
 */
export const MAX_STRING = 1024;
const TRUNCATED = '[truncated]';

/** Cut `text` to {@link MAX_STRING} characters (a marker is appended only when it was cut). */
export function truncateString(text: string): string {
  return text.length > MAX_STRING ? `${text.slice(0, MAX_STRING)}${TRUNCATED}` : text;
}

function normalise(key: string): string {
  return key.toLowerCase().replace(/[-_]/g, '');
}

const WHOLE_KEYS: ReadonlySet<string> = new Set(SENSITIVE_KEYS.map(normalise));

/** True when `key` is on the sensitive list (whole-key or suffix match). */
export function isSensitiveKey(key: string): boolean {
  if (typeof key !== 'string' || key.length === 0) return false;
  if (isSensitiveName(key)) return true;
  // A form/array name carries the real name inside brackets: `token[]`, `user[password]`,
  // `api_key[0]`. Every bracket segment is judged on its own.
  if (key.includes('[') || key.includes(']')) {
    return key.split(/[[\]]+/).some((segment) => segment.length > 0 && isSensitiveName(segment));
  }
  return false;
}

function isSensitiveName(key: string): boolean {
  const k = normalise(key);
  if (WHOLE_KEYS.has(k)) return true;
  return SENSITIVE_SUFFIXES.some((suffix) => k.endsWith(suffix));
}

function decodeName(name: string): string {
  if (!name.includes('%')) return name;
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

// `name=value` pairs. The name is a run of name characters that does not continue
// an earlier run (so a pair is found after `?`, `&`, `#`, `;`, whitespace, a quote,
// a slash or at the start). The value runs to the next separator and may itself
// contain `=` (base64 padding). One pass with the global flag masks every
// occurrence, repeated parameters included.
//
// This is the FREE-TEXT FALLBACK, for what is not a URL by shape (a log message, a job
// name, an env line). The scan finds each `name=` / `name:` and judges the NAME. A
// sensitive name's value is one run of value characters: it ends at whitespace, `&`,
// `;`, a quote, `<`, `>` or the end of the text, and NOT at `,` (a comma is legal inside
// a query value, `token=ab,S`) and NOT at `#` (a hash is a legal character inside a value;
// stopping there left `password=ab#S` half unmasked). A value that opens a `{` / `[` runs
// to its balanced close. The text after the value is kept. A name that is
// not sensitive consumes nothing, so a pair inside its value is found by the same scan
// (`OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer X`). Linear in the text length.
// A name may carry brackets (`token[]`, `user%5Bpassword%5D`): isSensitiveKey judges each
// bracket segment.
const VALUE_WORD = /[^&\s"';<>]+/y;
const EQ_PAIR = /(?<![\w.%[\]-])([\w.%[\]-]+)()(=)/g;
// Header-like `name: value` (`Password: x`), sensitive names only. The name may be quoted
// (util.inspect prints `{ 'x-api-key': 'S' }`): an optional closing quote sits before the colon.
const COLON_PAIR = /(?<![\w.%-])([\w.%-]+)['"]?()(:[ \t]*)/g;

// Auth-scheme names: the value is the whole rest of the header-like line, whatever the
// scheme (Basic, Bearer, Digest, AWS SigV4, ...) and however many `k=v` parameters it has.
const AUTH_KEYS: ReadonlySet<string> = new Set(['authorization', 'proxyauthorization']);

/**
 * End of the rest of a header-like line: the end of the text or line, or an unquoted
 * `"` / `'` that closes a string the line sits in (a JSON log line). A quoted parameter
 * (`response="S"`, also `response=\"S\"` once escaped) is part of the value.
 */
function lineEnd(text: string, start: number): number {
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '\n' || c === '\r' || c === "'") return i;
    if (c === '\\' && text[i + 1] === '"') {
      if (text[i - 1] !== '=') return i;
      const close = text.indexOf('\\"', i + 2);
      if (close === -1) return i;
      i = close + 1;
    } else if (c === '"') {
      if (text[i - 1] !== '=') return i;
      const close = text.indexOf('"', i + 1);
      if (close === -1) return i;
      i = close;
    }
  }
  return text.length;
}

// Cookie / Set-Cookie: the value is the rest of the header-like line, `a=1; b=2`. EVERY
// pair's value is masked (a cookie name is app-chosen: `sid`, `connect.sid`, `auth`), the
// names and the flags (`Path`, `HttpOnly`) are kept.
const COOKIE_KEYS: ReadonlySet<string> = new Set(['cookie', 'setcookie']);

function maskCookieLine(line: string): string {
  return line
    .split(';')
    .map((segment) => {
      const eq = segment.indexOf('=');
      return eq <= 0 ? segment : `${segment.slice(0, eq + 1)}${REDACTED}`;
    })
    .join(';');
}

const QUOTE_OPEN = /(\\*)(['"`])/y;

/**
 * A value that starts with a quote (util.inspect prints `{ token: 'S' }`, a message may
 * hold `password="S"`, an escaped string `password: \"S\"`): `[contentStart, end)` is the
 * text between the quotes. The closing quote is the same quote with the same backslash
 * run in front; an unclosed quote runs to the end of the line (fail closed).
 */
function quotedValue(text: string, start: number): { from: number; end: number } | null {
  QUOTE_OPEN.lastIndex = start;
  const m = QUOTE_OPEN.exec(text);
  if (m === null) return null;
  const run = m[1] ?? '';
  const quote = `${run}${m[2] ?? ''}`;
  const from = start + quote.length;
  for (let i = from; i < text.length; i++) {
    if (text.startsWith(quote, i) && (run.length > 0 || text[i - 1] !== '\\' || i === from)) {
      return { from, end: i };
    }
    if (text[i] === '\n') return { from, end: i };
  }
  return { from, end: text.length };
}

/** A `{...}` / `[...]` value (util.inspect of an object): index past the matching close. */
function balancedEnd(text: string, start: number): number {
  let depth = 0;
  let quote = '';
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
    } else if (c === "'" || c === '"' || c === '`') quote = c;
    else if (c === '{' || c === '[') depth += 1;
    else if (c === '}' || c === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return text.length; // unterminated: fail closed
}

/** Index just past the value that starts at `start` under `name`. */
function valueEnd(name: string, text: string, start: number): number {
  const key = normalise(decodeName(name));
  if (AUTH_KEYS.has(key) || COOKIE_KEYS.has(key)) return lineEnd(text, start);
  VALUE_WORD.lastIndex = start;
  return VALUE_WORD.test(text) ? VALUE_WORD.lastIndex : start;
}

function maskPairs(text: string, pair: RegExp): string {
  let out = '';
  let from = 0;
  pair.lastIndex = 0;
  for (let m = pair.exec(text); m !== null; m = pair.exec(text)) {
    const [whole, name = ''] = m;
    if (!isSensitiveKey(decodeName(name))) continue; // scan on, into the value
    const start = m.index + whole.length;
    const quoted = quotedValue(text, start);
    if (quoted !== null) {
      // keep the quotes, mask what is between them
      out += `${text.slice(from, quoted.from)}${REDACTED}`;
      from = quoted.end;
      pair.lastIndex = Math.max(quoted.end, start);
      continue;
    }
    if (text[start] === '{' || text[start] === '[') {
      const close = balancedEnd(text, start);
      out += `${text.slice(from, start)}${REDACTED}`;
      from = close;
      pair.lastIndex = close;
      continue;
    }
    const end = valueEnd(name, text, start);
    if (end === start) continue;
    const masked = COOKIE_KEYS.has(normalise(decodeName(name)))
      ? maskCookieLine(text.slice(start, end))
      : REDACTED;
    out += `${text.slice(from, start)}${masked}`;
    from = end;
    pair.lastIndex = end;
  }
  return out + text.slice(from);
}

// Structured redaction, run BEFORE the free-text scan: a string that is a URL (absolute,
// or a path with a query, as `req.url` / `url.full` / `http.target` are) is split into
// its parts and every query/fragment parameter is judged by its NAME. The value of a
// sensitive parameter is masked whole; the value of any other parameter that itself is a
// URL, a path with a query or a query string (`next=/cb?token=S`, also percent-encoded)
// is redacted the same way, recursively, to MAX_URL_DEPTH. Text that is not a URL is
// returned as null and left to the free-text fallback.
const MAX_URL_DEPTH = 3;
const URL_SHAPE = /^(?:[a-z][a-z0-9+.-]*:\/\/[^/?#\s]*|\/|\?)[^\s]*$/i;
const USERINFO = /^([a-z][a-z0-9+.-]*:\/\/[^/?#@:\s]*:)[^/?#@\s]*@/i;

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Percent-decode until the text stops changing, at most MAX_URL_DEPTH more times. */
function fullyDecode(text: string): string {
  let current = text;
  for (let i = 0; i < MAX_URL_DEPTH && current.includes('%'); i++) {
    const next = safeDecode(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

function maskQueryString(query: string, depth: number): string {
  return query
    .split('&')
    .map((part) => {
      const eq = part.indexOf('=');
      if (eq <= 0) return part;
      const name = part.slice(0, eq);
      const value = part.slice(eq + 1);
      if (value.length === 0) return part;
      if (isSensitiveKey(safeDecode(name))) return `${name}=${REDACTED}`;
      const decoded = safeDecode(value);
      if (depth >= MAX_URL_DEPTH) {
        // past the bound: a value that still nests a URL or a query is masked whole
        return URL_SHAPE.test(decoded) || (decoded.includes('=') && !/\s/.test(decoded))
          ? `${name}=${REDACTED}`
          : part;
      }
      if (decoded.includes('%')) {
        // encoded more than once: look at the fully decoded text; a nested secret found
        // there masks the whole value (re-encoding it level by level is not worth a bug)
        const deep = fullyDecode(decoded);
        if (maskNested(deep, depth + 1) !== deep) return `${name}=${REDACTED}`;
      }
      const inner = maskNested(decoded, depth + 1);
      if (inner === decoded) return part;
      return `${name}=${decoded === value ? inner : encodeURIComponent(inner)}`;
    })
    .join('&');
}

function maskNested(text: string, depth: number): string {
  const url = maskUrl(text, depth);
  if (url !== null) return url;
  return text.includes('=') && !/\s/.test(text) ? maskQueryString(text, depth) : text;
}

// A bare query string with no `?` and no whitespace (`url.query`, a form body):
// `next=%2Fcb%3Ftoken%3DS&ok=1`. Parsed like the query of a URL.
const BARE_QUERY = /^[\w.%[\]-]+=[^\s]*$/;

function maskUrl(text: string, depth: number): string | null {
  if (BARE_QUERY.test(text)) return maskQueryString(text, depth);
  if (!URL_SHAPE.test(text)) return null;
  const hash = text.indexOf('#');
  const head = hash === -1 ? text : text.slice(0, hash);
  const fragment = hash === -1 ? '' : text.slice(hash + 1);
  const q = head.indexOf('?');
  const base = (q === -1 ? head : head.slice(0, q)).replace(USERINFO, `$1${REDACTED}@`);
  const query = q === -1 ? null : head.slice(q + 1);
  let out = base;
  if (query !== null) out += `?${maskQueryString(query, depth)}`;
  if (hash !== -1) {
    out += `#${fragment.includes('=') ? maskQueryString(fragment, depth) : fragment}`;
  }
  return out;
}

/**
 * Mask the value of every `name=value` pair whose name is on the sensitive list.
 * Works on URLs, bare query strings (no leading `?`), fragments and, as a bounded
 * exception, on a pair sitting inside free text. It is not a free-text secret
 * detector: a secret interpolated into a message without a `name=` is not found.
 */
export function maskQueryParams(text: string): string {
  if (typeof text !== 'string') return text;
  return maskBoundedQueryParams(truncateString(text));
}

// A URL (or path with a query, or bare query) inside free text: every whitespace-delimited
// token is judged by shape, so an encoded nested query or a userinfo password in a message,
// a job name or an env line (`DATABASE_URL=postgres://u:S@h/db`) is parsed like a URL.
function maskUrlToken(token: string): string {
  const whole = maskUrl(token, 0);
  if (whole !== null) return whole;
  const sep = token.indexOf('://');
  if (sep < 1) return token;
  let start = sep;
  while (start > 0 && /[a-z0-9+.-]/i.test(token[start - 1] ?? '')) start -= 1;
  while (start < sep && !/[a-z]/i.test(token[start] ?? '')) start += 1;
  if (start >= sep) return token;
  const rest = token.slice(start);
  return `${token.slice(0, start)}${maskUrl(rest, 0) ?? rest}`;
}

function maskUrlTokens(text: string): string {
  if (!text.includes('?') && !text.includes('://') && !text.includes('=')) return text;
  return text
    .split(/(\s+)/)
    .map((token, i) => (i % 2 === 1 || token.length === 0 ? token : maskUrlToken(token)))
    .join('');
}

function maskBoundedQueryParams(bounded: string): string {
  const pairs = bounded.includes('=') ? maskPairs(bounded, EQ_PAIR) : bounded;
  return maskUrlTokens(pairs);
}

// A sensitive key inside a JSON text carried in a string value (an axios
// `err.config.data`, a logged request body string): `"password":"x"`, also when the
// JSON was escaped once more (`\"password\":\"x\"`). Whatever JSON value sits under
// the key is masked: a quoted string (either level), a bare scalar (number, boolean,
// null) or a whole array/object (found by balancing brackets, so nothing inside it
// survives). An unterminated value is masked to the end of the text (fail closed).
// The text can be escaped any number of times: the key's quote is preceded by a run of
// `n` backslashes (0, 1, 3, 7, ... one level each) and the value's quote carries the
// same run.
// `(?<!\\)` starts a match only at the beginning of a backslash run, so a run of n backslashes
// is tried once, not once per position (that was the quadratic of review round 3, finding 7).
const JSON_KEY = /(?<!\\)(\\*)"([^"\\]{1,128})\1"(\s*:\s*)/g;
const JSON_STRING_PLAIN = /"(?:[^"\\]|\\.)*"/y;
const JSON_SCALAR = /[^\s,}\]"\\]+/y;
const escapedStringRes = new Map<string, RegExp>();

/** A quoted string whose quotes are `quote` (a run of backslashes then `"`). */
function escapedStringRe(quote: string): RegExp {
  let re = escapedStringRes.get(quote);
  if (re === undefined) {
    const q = quote.replace(/\\/g, '\\\\');
    re = new RegExp(`${q}[\\s\\S]*?${q}(?=\\s*(?:,|\\}|\\]|${q}|$))`, 'y');
    escapedStringRes.set(quote, re);
  }
  return re;
}

/** Index just past the bracketed value starting at `start`, or -1 when unterminated. */
function bracketedEnd(text: string, start: number, backslash: string): number {
  const escaped = backslash.length > 0;
  const quote = `${backslash}"`;
  const innerQuote = `${'\\'.repeat(2 * backslash.length + 1)}"`; // a quote inside such a string
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped && text.startsWith(innerQuote, i)) {
        i += innerQuote.length - 1;
      } else if (text.startsWith(quote, i)) {
        inString = false;
        i += quote.length - 1;
      } else if (!escaped && c === '\\') {
        i += 1;
      }
    } else if (text.startsWith(quote, i)) {
      inString = true;
      i += quote.length - 1;
    } else if (c === '{' || c === '[') {
      depth += 1;
    } else if (c === '}' || c === ']') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function jsonValueEnd(text: string, start: number, backslash: string): number {
  const first = text[start];
  if (first === '{' || first === '[') {
    const end = bracketedEnd(text, start, backslash);
    return end === -1 ? text.length : end;
  }
  const stringRe = backslash.length > 0 ? escapedStringRe(`${backslash}"`) : JSON_STRING_PLAIN;
  for (const re of [stringRe, JSON_SCALAR]) {
    re.lastIndex = start;
    if (re.test(text)) return re.lastIndex;
  }
  return start;
}

function maskJsonPairs(text: string): string {
  if (!text.includes('"')) return text;
  let out = '';
  let from = 0;
  JSON_KEY.lastIndex = 0;
  for (let m = JSON_KEY.exec(text); m !== null; m = JSON_KEY.exec(text)) {
    const [whole, backslash = '', name = '', sep = ''] = m;
    if (!isSensitiveKey(name)) continue; // keep scanning inside the value: nested keys count
    const valueStart = m.index + whole.length;
    const end = jsonValueEnd(text, valueStart, backslash);
    if (end === valueStart) continue;
    const quote = `${backslash}"`;
    out += `${text.slice(from, m.index)}${quote}${name}${quote}${sep}${quote}${REDACTED}${quote}`;
    from = end;
    JSON_KEY.lastIndex = end;
  }
  return out + text.slice(from);
}

function maskHeaderPairs(text: string): string {
  if (!text.includes(':')) return text;
  return maskPairs(text, COLON_PAIR);
}

function scrubString(text: string): string {
  // truncate first (T6): every scan below sees at most MAX_STRING characters
  return maskJsonPairs(maskHeaderPairs(maskBoundedQueryParams(truncateString(text))));
}

function isBinary(value: object): boolean {
  return Buffer.isBuffer(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer;
}

function scrub(value: unknown, ancestors: object[], depth: number): unknown {
  if (typeof value === 'string') return scrubString(value);
  if (value === null || typeof value !== 'object') return value;
  if (isBinary(value) || value instanceof Date || value instanceof RegExp) return value;
  if (depth > MAX_DEPTH) return '[truncated]';
  if (ancestors.includes(value)) return '[circular]';

  ancestors.push(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => scrub(item, ancestors, depth + 1));
    }
    if (value instanceof Set) {
      return Array.from(value, (item) => scrub(item, ancestors, depth + 1));
    }
    if (value instanceof Map) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of value) {
        const key = String(k);
        out[key] = isSensitiveKey(key) ? REDACTED : scrub(v, ancestors, depth + 1);
      }
      return out;
    }
    if (value instanceof Error) {
      const out: Record<string, unknown> = {
        name: value.name,
        message: scrubString(value.message),
      };
      if (typeof value.stack === 'string') out.stack = scrubString(value.stack);
      copyEntries(value, out, ancestors, depth);
      // `cause` and an AggregateError's `errors` are non-enumerable: copyEntries does
      // not see them, but they are the root cause of a wrapped error, so they are kept,
      // scrubbed the same way (cycles and depth are bounded by `ancestors` / `depth`).
      for (const key of ['cause', 'errors'] as const) {
        let child: unknown;
        try {
          child = (value as unknown as Record<string, unknown>)[key];
        } catch {
          continue;
        }
        if (child !== undefined) out[key] = scrub(child, ancestors, depth + 1);
      }
      return out;
    }
    const toJSON = (value as { toJSON?: unknown }).toJSON;
    if (typeof toJSON === 'function') {
      return scrub(toJSON.call(value), ancestors, depth + 1);
    }
    const out: Record<string, unknown> = {};
    copyEntries(value, out, ancestors, depth);
    return out;
  } finally {
    ancestors.pop();
  }
}

function copyEntries(
  source: object,
  out: Record<string, unknown>,
  ancestors: object[],
  depth: number,
): void {
  for (const key of Object.keys(source)) {
    if (isSensitiveKey(key)) {
      out[key] = REDACTED;
      continue;
    }
    let child: unknown;
    try {
      child = (source as Record<string, unknown>)[key];
    } catch {
      out[key] = REDACTED; // a throwing getter is not read; fail closed
      continue;
    }
    out[key] = scrub(child, ancestors, depth + 1);
  }
}

/**
 * Deep scrub: a new value in which the whole value under every sensitive key (at
 * any depth, through arrays, Maps and `toJSON`) is replaced by `[redacted]` and
 * every string has its sensitive `name=value` pairs masked. The input is not
 * modified; binary values are returned as they are (unless under a sensitive key).
 */
export function redactValue(value: unknown): unknown {
  return scrub(value, [], 0);
}
