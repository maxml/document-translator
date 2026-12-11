// T1 / T2: what a log line or a span may say about an HTTP request. A request is described by
// its ROUTE TEMPLATE (`/items/:id`), method, status, duration and the SET of query parameter
// NAMES, never a query value, userinfo, fragment or the raw URL / target; and by four headers
// only (`user-agent` <= 256 chars, `content-type`, `content-length`, `x-request-id` <= 128 chars
// of [A-Za-z0-9._-]). Every other header is dropped: absent, not masked.
import { truncateString } from './redaction';

/** The only request headers that are ever recorded (T2). */
export const ALLOWED_HEADERS: readonly string[] = [
  'user-agent',
  'content-type',
  'content-length',
  'x-request-id',
];

const MAX_URL_CHARS = 2048;
const MAX_NAMES = 32;
const MAX_HEADER_CHARS = 256;
const PARAM_NAME = /^[A-Za-z0-9_.[\]-]{1,64}$/;
const REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;
const CONTENT_LENGTH = /^\d{1,12}$/;

function safeDecode(text: string): string {
  if (!text.includes('%')) return text;
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * The SET of parameter names of a query string (`a=1&b=2&a=3` -> `['a', 'b']`), in order of
 * first appearance. A name that is not a plain bounded name is dropped; values are never read.
 */
export function queryNames(query: string): string[] {
  const names: string[] = [];
  const seen = new Set<string>();
  const bounded = query.length > MAX_URL_CHARS ? query.slice(0, MAX_URL_CHARS) : query;
  for (const part of bounded.split('&')) {
    const eq = part.indexOf('=');
    const name = safeDecode(eq === -1 ? part : part.slice(0, eq));
    if (!PARAM_NAME.test(name) || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
    if (names.length >= MAX_NAMES) break;
  }
  return names;
}

/** The parameter names of a request target or URL (`/p?a=1#f`, `http://h/p?a=1`). */
export function targetQueryNames(target: string): string[] {
  const bounded = target.length > MAX_URL_CHARS ? target.slice(0, MAX_URL_CHARS) : target;
  const q = bounded.indexOf('?');
  if (q === -1) return [];
  const hash = bounded.indexOf('#', q);
  return queryNames(bounded.slice(q + 1, hash === -1 ? undefined : hash));
}

/** Printable ASCII only, cut to `max` characters: a header text that is safe to write. */
export function printableAscii(text: string, max: number): string {
  const cut = text.length > max ? text.slice(0, max) : text;
  return cut.replace(/[^\x20-\x7e]/g, '?');
}

function headerString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

/**
 * The T2 value of one header, or undefined when the header is not on the allow-list or its
 * value fails the header's policy (`x-request-id` outside `[A-Za-z0-9._-]{1,128}`,
 * `content-length` not digits). `user-agent` and `content-type` are cut to 256 characters.
 */
export function allowedHeaderValue(name: string, value: unknown): string | undefined {
  const text = headerString(value);
  if (text === undefined) return undefined;
  switch (name.toLowerCase()) {
    case 'user-agent':
    case 'content-type':
      return text.length === 0 ? undefined : printableAscii(text, MAX_HEADER_CHARS);
    case 'content-length':
      return CONTENT_LENGTH.test(text) ? text : undefined;
    case 'x-request-id':
      return REQUEST_ID.test(text) ? text : undefined;
    default:
      return undefined;
  }
}

interface RequestLike {
  method?: unknown;
  url?: unknown;
  headers?: unknown;
  routeOptions?: { url?: unknown } | null;
  routerPath?: unknown;
}

function routeOf(req: RequestLike): string {
  let route: unknown;
  try {
    route = req.routeOptions?.url ?? req.routerPath;
  } catch {
    route = undefined;
  }
  return typeof route === 'string' && route.length > 0 ? route : 'unmatched';
}

/**
 * The pino `req` serializer (T1/T2): `{method, route, query_names, user_agent, content_type,
 * content_length, request_id}`. No URL, path, query value, host, address or other header.
 */
export function serializeRequest(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return {};
  // A plain object is a record the caller built: the field registry judges each of its fields
  // (an unlisted one reads `[redacted]`). Only a real request object (Fastify's, Node's) is
  // reduced to the allow-list here.
  const proto = Object.getPrototypeOf(value) as unknown;
  if (proto === Object.prototype || proto === null) return value as Record<string, unknown>;
  const req = value as RequestLike;
  const out: Record<string, unknown> = {};
  if (typeof req.method === 'string') out.method = req.method;
  out.route = routeOf(req);
  const url = typeof req.url === 'string' ? truncateString(req.url) : '';
  const names = targetQueryNames(url);
  if (names.length > 0) out.query_names = names;
  const headers =
    typeof req.headers === 'object' && req.headers !== null
      ? (req.headers as Record<string, unknown>)
      : {};
  const fields: ReadonlyArray<readonly [string, string]> = [
    ['user-agent', 'user_agent'],
    ['content-type', 'content_type'],
    ['content-length', 'content_length'],
    ['x-request-id', 'request_id'],
  ];
  for (const [header, key] of fields) {
    const v = allowedHeaderValue(header, headers[header]);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/** The pino `res` serializer: the status code only. */
export function serializeResponse(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return {};
  const status = (value as { statusCode?: unknown }).statusCode;
  return typeof status === 'number' ? { statusCode: status } : {};
}
