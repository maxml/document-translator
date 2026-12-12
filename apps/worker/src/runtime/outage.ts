import type { HeldAttempt } from '@document-translator/queue';

/**
 * An engine that is unreachable or times out is an outage, not a fault of the unit: it never uses up the unit's failure
 * cap, and it is bounded by the job deadline, after which the job ends with the code below, which names the engine.
 */
export type OutageCode = 'engine_unavailable' | 'pdf_engine_unavailable';

/** Thrown by a handler that knows its engine was away; the runtime waits and delivers the item again. */
export class EngineOutageError extends Error {
  constructor(readonly code: OutageCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EngineOutageError';
  }
}

/** The longest wait between two attempts, in steps of the base wait: with the shipped 5 s this is 30 s. */
const LONGEST_WAIT_STEPS = 6;

/** The status the translation engine gives when it is up and failed on this very request: a fault, not an outage. */
const ENGINE_FAILED_ON_REQUEST = 500;

/**
 * The outage an error stands for, or null when the error is anything else. `itemAborted` says whether the runtime ended
 * the attempt itself: an engine call that reports `aborted` without that ended by its own time limit, so it timed out.
 * The translation engine's error is recognised by its name, so every copy of the engine package is recognised.
 */
export function outageCodeOf(error: unknown, itemAborted: boolean): OutageCode | null {
  if (error instanceof EngineOutageError) return error.code;
  const { name, code, httpStatus } = (error ?? {}) as { name?: unknown; code?: unknown; httpStatus?: unknown };
  if (name !== 'EngineError') return null;
  if (code === 'engine_timeout' || (code === 'aborted' && !itemAborted)) return 'engine_unavailable';
  if (code === 'engine_unavailable' && httpStatus !== ENGINE_FAILED_ON_REQUEST) return 'engine_unavailable';
  return null;
}

/** How many attempts of this item ended in an outage, as recorded on the item. */
export function outagesOf(held: HeldAttempt): number {
  const count = (held.data?.['runtimeOutage'] as { count?: unknown } | undefined)?.count;
  return typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : 0;
}

/** The wait after the n-th outage in a row: it doubles from the base wait up to the longest one. */
export function outageWaitS(count: number, baseS: number): number {
  return baseS * Math.min(2 ** (Math.max(1, count) - 1), LONGEST_WAIT_STEPS);
}
