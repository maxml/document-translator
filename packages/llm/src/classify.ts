import type { FailureCode } from './types';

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
