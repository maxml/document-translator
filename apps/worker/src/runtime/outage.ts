import type { HeldAttempt } from '@document-translator/queue';

/**
 * An engine that is unreachable or times out is an outage, not a fault of the unit: it never uses up the unit's failure
 * cap, and it is bounded by the job deadline, after which the job ends with the code below, which names the engine.
 *
 * A document that itself makes the engine fail ends within a small number of attempts with a clear error, while an
 * engine that is away for any other reason is waited for. The two are told apart by `lost`: the engine was up, took
 * the work of this item and was lost on it.
 */
export type OutageCode = 'engine_unavailable' | 'pdf_engine_unavailable';

export interface Outage {
  code: OutageCode;
  lost: boolean;
}

/** Thrown by a handler that knows its engine was away; the runtime waits and delivers the item again. */
export class EngineOutageError extends Error {
  /** The engine had taken the work of this item and was lost on it. */
  lostAtWork: boolean;
  constructor(readonly code: OutageCode, message: string, options: { cause?: unknown; lostAtWork?: boolean } = {}) {
    super(message, { cause: options.cause });
    this.name = 'EngineOutageError';
    this.lostAtWork = options.lostAtWork === true;
  }
}

/**
 * How often an engine may be lost on one item before the document is taken for the cause. A person who restarts an
 * engine two or three times during one document stays below it.
 */
export const ENGINE_LOSS_MAX = 5;

/** The error code of a job whose document makes the engine fail. */
export const DOCUMENT_BREAKS_ENGINE = 'document_breaks_engine';

/** The longest wait between two attempts, in steps of the base wait: with the shipped 5 s this is 30 s. */
const LONGEST_WAIT_STEPS = 6;

/** The status the translation engine gives when it is up and failed on this very request: a fault, not an outage. */
const ENGINE_FAILED_ON_REQUEST = 500;

/**
 * The outage an error stands for, or null when the error is anything else. `itemAborted` says whether the runtime ended
 * the attempt itself: an engine call that reports `aborted` without that ended by its own time limit, so it timed out.
 * The translation engine's error is recognised by its name, so every copy of the engine package is recognised.
 */
export function outageOf(error: unknown, itemAborted: boolean): Outage | null {
  if (error instanceof EngineOutageError) return { code: error.code, lost: error.lostAtWork };
  const { name, code, httpStatus, lostAtWork } = (error ?? {}) as { name?: unknown; code?: unknown; httpStatus?: unknown; lostAtWork?: unknown };
  if (name !== 'EngineError') return null;
  const away =
    code === 'engine_timeout' ||
    (code === 'aborted' && !itemAborted) ||
    (code === 'engine_unavailable' && httpStatus !== ENGINE_FAILED_ON_REQUEST);
  return away ? { code: 'engine_unavailable', lost: lostAtWork === true } : null;
}

/** What earlier attempts recorded on the item: those that ended in an outage, and those among them that lost the engine. */
export function outagesOf(held: HeldAttempt): { count: number; losses: number } {
  const note = held.data?.['runtimeOutage'] as { count?: unknown; losses?: unknown } | undefined;
  const whole = (value: unknown): number => (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0);
  return { count: whole(note?.count), losses: whole(note?.losses) };
}

/** The wait after the n-th outage in a row: it doubles from the base wait up to the longest one. */
export function outageWaitS(count: number, baseS: number): number {
  return baseS * Math.min(2 ** (Math.max(1, count) - 1), LONGEST_WAIT_STEPS);
}
