import type { FailureCode, ProviderFailureDetail } from './types';

// A short identifier such as `model_not_found` or `messages[0].role`; anything with a space or longer is not one and is dropped.
const SHORT_ID = /^[A-Za-z0-9_.:\-[\]]{1,64}$/;

function shortId(value: unknown): string | undefined {
  return typeof value === 'string' && SHORT_ID.test(value) ? value : undefined;
}

// One line of at most 200 characters; the provider adapter has already dropped any message that repeats the request.
function oneLine(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\r\n]/.test(value) ? value : undefined;
}

/** The HTTP status and the provider's error code, type, param and kept message, when the provider answered. */
export function detailOf(error: unknown): ProviderFailureDetail | undefined {
  const status = statusOf(error);
  if (status === null) return undefined;
  const raw = error as { providerCode?: unknown; providerType?: unknown; providerParam?: unknown; providerMessage?: unknown };
  const code = shortId(raw.providerCode);
  const type = shortId(raw.providerType);
  const param = shortId(raw.providerParam);
  const message = oneLine(raw.providerMessage);
  return {
    status,
    ...(code === undefined ? {} : { code }),
    ...(type === undefined ? {} : { type }),
    ...(param === undefined ? {} : { param }),
    ...(message === undefined ? {} : { message }),
  };
}

// Only an object with a numeric status counts as an HTTP answer from the provider.
function statusOf(error: unknown): number | null {
  if (typeof error !== 'object' || error === null) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : null;
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

// Precedence: caller abort, HTTP status, our timeout, foreign AbortError, anything else. Messages are never read.
export function classifyFailure(
  error: unknown,
  context: { callerAborted: boolean; timedOut: boolean },
): { code: FailureCode | 'provider_aborted'; answered: boolean } {
  const status = statusOf(error);
  const answered = status !== null;
  if (context.callerAborted) return { code: 'provider_aborted', answered };
  if (status !== null) {
    if (status === 429) return { code: 'provider_quota', answered };
    if (status >= 500) return { code: 'provider_unavailable', answered };
    return { code: 'provider_invalid_request', answered };
  }
  if (context.timedOut) return { code: 'provider_timeout', answered };
  if (isAbortError(error)) return { code: 'provider_timeout', answered };
  return { code: 'provider_unavailable', answered };
}
