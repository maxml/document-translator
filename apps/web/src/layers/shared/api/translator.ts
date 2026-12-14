// The calls of the translator REST API (auth and jobs) and the one failure model every screen reads.
//
// - The session is an httpOnly cookie the API sets; this code never sees or stores a token, it only sends the
//   cookie along (`credentials: 'include'`).
// - A refusal of the API (a problem, or the auth routes' `{ code, message }` body) becomes an `ApiError` of kind
//   `problem` whose message and next step come from the shared error catalogue, so every code has its own text.
// - A request that never got an answer (offline, the API down, a reset connection) becomes an `ApiError` of kind
//   `connection`, which the screens show as a lost connection and retry.
import { errorText } from '../types';
import { joinApiUrl, resolveApiBaseUrl } from '../config/runtime';

export type ApiErrorKind = 'problem' | 'connection';

export interface ApiErrorInit {
  kind: ApiErrorKind;
  status: number;
  code: string;
  message: string;
  nextStep: string;
  detail?: string;
  correlationId?: string;
  retryAfterSeconds?: number;
}

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  readonly code: string;
  readonly nextStep: string;
  readonly detail?: string;
  readonly correlationId?: string;
  readonly retryAfterSeconds?: number;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = 'ApiError';
    this.kind = init.kind;
    this.status = init.status;
    this.code = init.code;
    this.nextStep = init.nextStep;
    this.detail = init.detail;
    this.correlationId = init.correlationId;
    this.retryAfterSeconds = init.retryAfterSeconds;
    Object.setPrototypeOf(this, ApiError.prototype);
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

export function isConnectionLost(value: unknown): boolean {
  return isApiError(value) && value.kind === 'connection';
}

/** The text of a failure for a screen: the catalogue's message and next step for the code of the failure. */
export interface FailureText {
  code: string;
  message: string;
  nextStep: string;
}

/** The message and next step of a job or request failure code, from the shared catalogue. */
export function failureText(code: string, fallbackMessage?: string): FailureText {
  const known = errorText(code);
  if (known !== undefined) return { code, message: known.message, nextStep: known.next_step };
  return {
    code,
    message: fallbackMessage ?? `The service reported the error ${code}.`,
    nextStep: 'Try again in a few minutes. If it keeps happening, give the operator the code shown with this message.',
  };
}

const CONNECTION_LOST = {
  code: 'connection_lost',
  message: 'The connection to the service was lost.',
  nextStep: 'Check your network connection. This page keeps trying and carries on by itself when the service answers again.',
} as const;

export function connectionLostText(): FailureText {
  return { ...CONNECTION_LOST };
}

// The browser asks the web server which API origin to call, once. An injected `window.__APP_CONFIG__` (tests, a
// host page) wins; a failed ask falls back to the build-time value, then to the same origin.
let browserBase: Promise<string> | undefined;

export function resetApiBaseForTests(): void {
  browserBase = undefined;
}

function apiBase(): Promise<string> {
  const injected = (globalThis as { __APP_CONFIG__?: { apiUrl?: string } }).__APP_CONFIG__?.apiUrl;
  if (injected != null) return Promise.resolve(injected);
  if (typeof window === 'undefined') return Promise.resolve(resolveApiBaseUrl());
  browserBase ??= fetch('/config', { cache: 'no-store' })
    .then((response) => response.json() as Promise<{ apiUrl?: unknown }>)
    .then((config) => (typeof config.apiUrl === 'string' ? config.apiUrl : ''))
    .catch(() => {
      browserBase = undefined;
      return process.env.NEXT_PUBLIC_API_URL ?? '';
    });
  return browserBase;
}

const STATUS_CODE: Readonly<Record<number, string>> = {
  401: 'unauthenticated',
  413: 'upload_too_large',
  429: 'rate_limited',
  500: 'internal_error',
  502: 'intake_unavailable',
  503: 'intake_unavailable',
  504: 'intake_unavailable',
};

async function problemOf(response: Response): Promise<ApiError> {
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(await response.text());
    if (typeof parsed === 'object' && parsed !== null) body = parsed as Record<string, unknown>;
  } catch {
    body = {};
  }
  const code = typeof body.code === 'string' && body.code !== '' ? body.code : `http_${response.status}`;
  const serverMessage = typeof body.message === 'string' ? body.message : undefined;
  // An answer with no code of its own (a proxy's page, a framework's bare refusal) is read by its status where the
  // catalogue has a text for that status; the code stays `http_<status>` so the operator sees what really came back.
  const known = errorText(code) ?? (body.code === undefined ? errorText(STATUS_CODE[response.status] ?? '') : undefined);
  const retry = Number(response.headers.get('retry-after'));
  const fallbackMessage =
    serverMessage ?? `The service answered with status ${response.status}, which is not one of its own errors.`;
  return new ApiError({
    kind: 'problem',
    status: response.status,
    code,
    message: known?.message ?? fallbackMessage,
    nextStep:
      known?.next_step ??
      (typeof body.next_step === 'string'
        ? body.next_step
        : 'Try again in a few minutes. If it keeps happening, tell the operator the code shown with this message.'),
    detail: typeof body.detail === 'string' ? body.detail : undefined,
    correlationId: typeof body.correlation_id === 'string' ? body.correlation_id : undefined,
    retryAfterSeconds: Number.isFinite(retry) && retry > 0 ? retry : undefined,
  });
}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const base = await apiBase();
  let response: Response;
  try {
    response = await fetch(joinApiUrl(base, path), { credentials: 'include', ...init });
  } catch (cause) {
    throw new ApiError({
      kind: 'connection',
      status: 0,
      ...CONNECTION_LOST,
      nextStep: CONNECTION_LOST.nextStep,
      detail: cause instanceof Error ? cause.message : undefined,
    });
  }
  if (!response.ok) throw await problemOf(response);
  return response;
}

async function json<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    throw new ApiError({
      kind: 'problem',
      status: response.status,
      code: 'unreadable_response',
      message: 'The service answered with something that is not valid JSON.',
      nextStep: 'Reload the page. If it keeps happening, tell the operator.',
    });
  }
}

function jsonInit(body: unknown, method = 'POST'): RequestInit {
  return { method, headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body) };
}

export interface Credentials {
  email: string;
  password: string;
}

export async function registerAccount(credentials: Credentials): Promise<{ accountId: string }> {
  return json(await call('/auth/register', jsonInit(credentials)));
}

export async function signIn(credentials: Credentials): Promise<{ accountId: string }> {
  return json(await call('/auth/session', jsonInit(credentials)));
}

export async function signOut(): Promise<void> {
  await call('/auth/session', { method: 'DELETE' });
}

export async function currentAccount(): Promise<{ accountId: string }> {
  return json(await call('/auth/me', { headers: { accept: 'application/json' } }));
}

export interface JobStatus {
  id: string;
  state: string;
  percent: number | null;
  units: { done: number; dead: number; total: number };
  source_language: string | null;
  source_language_origin: 'user' | 'detected' | null;
  error_code: string | null;
  improved_blocks: number;
  low_confidence: boolean;
  low_confidence_count: number;
  /**
   * The parts a PDF job kept in the source language, with their source text (each at most 1000 characters, `truncated`
   * when cut), and how many are not listed; null for a job without such a list (a Markdown job, or before the result).
   */
  kept_strings: KeptStrings | null;
  /**
   * How many strings of a PDF job the automatic check flagged and the language model never saw, and why (reason names to
   * counts, adding up to `count`); those strings stay as the machine translation wrote them. Null for a job without it.
   */
  flagged_not_sent: FlaggedNotSent | null;
}

export interface FlaggedNotSent {
  count: number;
  reasons: Record<string, number>;
}

export interface KeptStrings {
  items: Array<{ text: string; truncated: boolean }>;
  omitted: number;
}

export const TERMINAL_STATES = ['succeeded', 'failed', 'cancelled'] as const;

/** What a job state is called on screen. */
export const STATE_LABEL: Record<string, string> = {
  received: 'Received',
  checking: 'Checking the file',
  queued: 'Waiting for a free worker',
  running: 'Translating',
  succeeded: 'Translation ready',
  failed: 'Translation failed',
  cancelled: 'Cancelled',
};

/** What a status means on a screen. Every screen reads a status through this, so none can leave out what it says. */
export interface StatusView {
  /** The state in words; a finished job with blocks left in the source language says so here too. */
  label: string;
  /** How many blocks failed the answer check and hold their source text (0 for none). */
  kept: number;
  /** The sentence that names the count and says those blocks stayed in the source language; null when none did. */
  keptNotice: string | null;
  /** True when every part stayed in the source language: the page must not present the result as a translation. */
  nothingTranslated: boolean;
}

/**
 * A block the service counts in `low_confidence_count` failed the answer check and holds its source text in the
 * output. That is so whether or not the share is high enough for `low_confidence`, which is only the stronger
 * warning. A finished job with such blocks is therefore never shown as a plain success.
 */
export function statusView(status: JobStatus): StatusView {
  const base = STATE_LABEL[status.state] ?? status.state;
  const kept = Number.isFinite(status.low_confidence_count) && status.low_confidence_count > 0 ? Math.floor(status.low_confidence_count) : 0;
  if (kept === 0) return { label: base, kept: 0, keptNotice: null, nothingTranslated: false };
  // Every part counted: the file is the source text and nothing more. Total 0 means no count of parts is reported.
  if (status.state === 'succeeded' && status.units.total > 0 && kept >= status.units.total) {
    return {
      label: 'Nothing was translated',
      kept,
      keptNotice: 'Nothing was translated: every part of the text stayed in the source language, so the file is the original text.',
      nothingTranslated: true,
    };
  }
  const noun = kept === 1 ? 'part of the text' : 'parts of the text';
  const keptNotice = `${kept} ${noun} could not be translated and ${kept === 1 ? 'stays' : 'stay'} in the source language in the translated file.`;
  const label =
    status.state === 'succeeded'
      ? `${base}, ${kept} ${noun} left in the source language`
      : base;
  return { label, kept, keptNotice, nothingTranslated: false };
}

export function isTerminal(state: string): boolean {
  return (TERMINAL_STATES as readonly string[]).includes(state);
}

export interface NewJob {
  file: File;
  sourceLanguage: string;
  targetLanguage: string;
  idempotencyKey: string;
}

export async function createJob(input: NewJob): Promise<{ id: string }> {
  const query = new URLSearchParams({ targetLanguage: input.targetLanguage });
  if (input.sourceLanguage !== '') query.set('sourceLanguage', input.sourceLanguage);
  const form = new FormData();
  form.append('file', input.file, input.file.name);
  const response = await call(`/jobs?${query.toString()}`, {
    method: 'POST',
    headers: { 'idempotency-key': input.idempotencyKey, accept: 'application/json' },
    body: form,
  });
  return json(response);
}

export async function getJob(id: string, signal?: AbortSignal): Promise<JobStatus> {
  return json(await call(`/jobs/${encodeURIComponent(id)}`, { headers: { accept: 'application/json' }, signal }));
}

/**
 * The account a job just made belongs to, or undefined when that cannot be shown. The API answers a job only to its
 * owner, so a status that comes back between two identical answers of /auth/me proves the job is that account's; if
 * the person at the cookie changed meanwhile (another tab signed out and in) nothing is claimed.
 */
export async function verifiedOwner(jobId: string): Promise<string | null | undefined> {
  try {
    const before = await currentAccount();
    await getJob(jobId);
    const after = await currentAccount();
    return before.accountId === after.accountId ? before.accountId : null;
  } catch (error) {
    // null: the API answered and the job is not this account's (or there is no session): no point asking again.
    // undefined: no answer was had (a lost connection, a 429, a 5xx): the caller may try again.
    return isApiError(error) && error.kind === 'problem' && error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)
      ? null
      : undefined;
  }
}

export interface Download {
  blob: Blob;
  filename: string;
}

const EXTENSIONS: Record<string, string> = {
  'text/markdown': 'md',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
};

function filenameOf(response: Response, id: string): string {
  const disposition = response.headers.get('content-disposition') ?? '';
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (encoded?.[1] !== undefined) {
    try {
      return decodeURIComponent(encoded[1]);
    } catch {
      // fall through to the plain form
    }
  }
  const plain = /filename="([^"]+)"/i.exec(disposition);
  if (plain?.[1] !== undefined) return plain[1];
  const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim() ?? '';
  return `translation-${id.slice(0, 8)}.${EXTENSIONS[type] ?? 'txt'}`;
}

export async function downloadOutput(id: string): Promise<Download> {
  const response = await call(`/jobs/${encodeURIComponent(id)}/output`);
  return { blob: await response.blob(), filename: filenameOf(response, id) };
}
