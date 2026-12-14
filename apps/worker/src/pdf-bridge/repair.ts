import type { AcceptResult, PostEngineResult, PostEngineStep, QueueFencedTx } from '@document-translator/translate';
import type { HeldAttempt } from '@document-translator/queue';

/**
 * What a refused or unchanged string of a PDF run gets, in this order: a model repair of the whole string (only when
 * the improvement step is there and the run's repair time is not used up), then the sentence-by-sentence translation
 * through the engine, then the source text for what still fails. The functions here have no database and no network of
 * their own: the ports are handed in, so a plain unit spec can drive every branch with fakes.
 */

/** The time the model may take. All three are far below the engine's own timeout for one string (300 s). */
export interface RepairLimits {
  /** From the first repair of a run to the last moment a new repair may start. */
  runBudgetMs: number;
  /** One string's repair, from the moment it holds a slot. */
  stringBudgetMs: number;
  /** The whole path of one string (model, then sentences), from its start; well below the engine's 300 s. */
  pathBudgetMs: number;
  /** Repairs of one worker at the same time. */
  parallel: number;
}

export const repairLimits: RepairLimits = { runBudgetMs: 120_000, stringBudgetMs: 60_000, pathBudgetMs: 150_000, parallel: 2 };

/** What `translateBySentence` (the pure sentence module) gives back. */
export interface SentenceResult {
  text: string;
  total: number;
  /** The sentences that kept their source text. */
  kept: string[];
}
export type BySentence = (deps: {
  text: string;
  /** The source language of the run: it chooses how the text is cut into sentences. */
  language: string;
  /** null for a sentence the engine refused; a throw is an engine failure and passes through. */
  translateOne: (sentence: string, signal: AbortSignal) => Promise<string | null>;
  /** Called per sentence, and once more for the joined text against the whole source. */
  accept: (source: string, answer: string) => boolean;
  signal: AbortSignal;
}) => Promise<SentenceResult>;

/**
 * Why a flagged string did not reach the model of a run that has one:
 * `run_budget` the repair window of the run (the time since its first flagged string) had closed when the string asked;
 * `slots_busy` the string waited for a repair slot until the window closed;
 * "Not sent" means the step was never called, so no request can have reached the provider. Once the step has been called
 * the string is never here, whatever came of it: the step records its own outcome (the job cap, a provider failure, the
 * turn limit, the string's time limit, a failure of its own), and the status reader counts those records.
 */
export type NotSentReason = 'run_budget' | 'slots_busy';

export interface RepairPorts {
  /** The improvement step of the Markdown path; absent when no provider stage is wired. */
  step: PostEngineStep | undefined;
  /**
   * The improvement rule flags the string (the engine's answer was refused, or came back unchanged). Only a flagged string
   * opens the window of the run, takes a repair slot or is counted as not sent: an accepted string is not a candidate.
   */
  flagged: boolean;
  held: HeldAttempt;
  jobId: string;
  subjectId: string;
  position: number;
  source: string;
  target: string;
  text: string;
  /** The engine's answer (accepted or not), or the source text when the engine gave none. */
  candidate: string;
  /** Why the candidate failed the check; null for an accepted answer. */
  failure: string | null;
  /** The answer check of the Markdown path plus the placeholders of the whole string. */
  check: (text: string) => AcceptResult;
  /** The placeholders `{vN}` of the source are all in the text, as many times. */
  placeholders: (text: string) => boolean;
  units: () => Promise<Array<{ position: number; sourceText: string; resultText: string | null }>>;
  /** The caller's own signal (the engine's call going away, the bridge deadline). Its abort is never swallowed. */
  signal: AbortSignal;
  /** Sentence fallback, only used when the string was refused (not for an accepted answer that only looks untranslated). */
  fallback: {
    translateOne: (sentence: string, signal: AbortSignal) => Promise<string | null>;
    accept: (source: string, answer: string) => boolean;
    bySentence: BySentence;
  } | null;
  /** The run's budget and slots. */
  budget: Budget;
  now?: () => number;
}

export interface RepairOutcome {
  /** The text to answer with. */
  text: string;
  /** The model repaired it and the text passed the check. */
  improved: boolean;
  /** Part of the string, or all of it, kept its source text (so it is not fully translated). Never set for `improved`. */
  notFull: boolean;
  /** The step's record, to be written in the same fenced write as the settlement. */
  inTx?: (tx: QueueFencedTx) => Promise<void>;
  /** Set when the string was flagged, a model stage is wired, and the string still did not reach the model. */
  modelNotSent?: NotSentReason;
}

/** The slots and the clock of one worker's repairs. */
export class Budget {
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  constructor(readonly limits: RepairLimits = repairLimits) {}

  /** Waits for a slot; false when the deadline or the signal came first (the slot is not held then). */
  async acquire(until: number, signal: AbortSignal, now: () => number): Promise<boolean> {
    if (this.active < this.limits.parallel) { this.active += 1; return true; }
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => settle(false), Math.max(0, until - now()));
      const settle = (granted: boolean): void => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        const at = this.waiting.indexOf(grant);
        if (at >= 0) this.waiting.splice(at, 1);
        resolve(granted);
      };
      const grant = (): void => { this.active += 1; settle(true); };
      const onAbort = (): void => settle(false);
      signal.addEventListener('abort', onAbort, { once: true });
      this.waiting.push(grant);
    });
  }

  release(): void {
    this.active -= 1;
    const next = this.waiting.shift();
    if (next !== undefined) next();
  }
}

/** The engine calls of the sentence path, per worker: two at once, so that one PDF does not flood the free engine. */
export const engineLimits: RepairLimits = { runBudgetMs: 0, stringBudgetMs: 0, pathBudgetMs: 0, parallel: 2 };

/** Runs the work when a slot is free; throws the signal's reason when the signal stops first. */
export async function withSlot<T>(slots: Budget, signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  const granted = await slots.acquire(Date.now() + 300_000, signal, Date.now);
  if (!granted) throw signal.aborted ? (signal.reason ?? new Error('aborted')) : new Error('no engine slot');
  try {
    return await work();
  } finally {
    slots.release();
  }
}

/** The error code of a write the queue refused because the item is no longer the active attempt of its job. */
export const isStale = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === 'stale_attempt';

/**
 * One model repair of the whole string. Never throws for a model failure of any kind: a timeout, a refusal, a thrown
 * error all give null. It throws only when the caller's own signal stopped or the attempt went stale.
 */
async function modelRepair(
  ports: RepairPorts, startedAt: { value: number | null },
): Promise<{ step: PostEngineResult | null; notSent?: NotSentReason }> {
  const { step } = ports;
  // No model stage, or a string the improvement rule leaves alone: no clock, no slot, nothing to report.
  if (step === undefined || !ports.flagged) return { step: null };
  const now = ports.now ?? Date.now;
  startedAt.value ??= now();
  const limits = ports.budget.limits;
  const runEnd = startedAt.value + limits.runBudgetMs;
  if (now() >= runEnd) return { step: null, notSent: 'run_budget' };
  const granted = await ports.budget.acquire(runEnd, ports.signal, now);
  if (!granted) {
    if (ports.signal.aborted) throw ports.signal.reason ?? new Error('aborted');
    return { step: null, notSent: 'slots_busy' };
  }
  try {
    if (now() >= runEnd) return { step: null, notSent: 'run_budget' };
    const own = AbortSignal.timeout(limits.stringBudgetMs);
    const signal = AbortSignal.any([ports.signal, own]);
    try {
      return {
        step: await step({
          held: ports.held, signal, limit: own, jobId: ports.jobId, unitId: ports.subjectId, position: ports.position,
          sourceLanguage: ports.source, targetLanguage: ports.target, sourceText: ports.text,
          candidate: ports.candidate, failure: ports.failure, check: ports.check, units: ports.units,
        }),
      };
    } catch (error) {
      if (ports.signal.aborted || isStale(error)) throw error;
      // The step was called: a request may have gone out, so this is never "not sent" (the real step records its own failures).
      return { step: null };
    }
  } finally {
    ports.budget.release();
  }
}

export async function repairString(ports: RepairPorts, startedAt: { value: number | null }): Promise<RepairOutcome> {
  const clock = ports.now ?? Date.now;
  const pathEnd = clock() + ports.budget.limits.pathBudgetMs;
  const { step, notSent } = await modelRepair(ports, startedAt);
  if (step?.text != null && ports.check(step.text).ok) {
    return { text: step.text, improved: true, notFull: false, ...(step.inTx ? { inTx: step.inTx } : {}) };
  }
  const inTx = step?.inTx;
  const rest = (outcome: Omit<RepairOutcome, 'inTx' | 'modelNotSent'>): RepairOutcome => ({
    ...outcome, ...(inTx ? { inTx } : {}), ...(notSent === undefined ? {} : { modelNotSent: notSent }),
  });
  // An accepted answer that only looked untranslated stands as it is.
  if (ports.failure === null) return rest({ text: ports.candidate, improved: false, notFull: false });
  const { fallback } = ports;
  if (fallback === null) return rest({ text: ports.text, improved: false, notFull: true });
  // One deadline for the whole path of the string: when it passes, no sentence call starts and the string keeps its source.
  const deadline = AbortSignal.timeout(Math.max(0, pathEnd - clock()));
  const signal = AbortSignal.any([ports.signal, deadline]);
  let result: SentenceResult;
  try {
    result = await fallback.bySentence({ text: ports.text, language: ports.source, translateOne: fallback.translateOne, accept: fallback.accept, signal });
  } catch (error) {
    if (ports.signal.aborted || isStale(error)) throw error;
    // Only the deadline of the string ends in kept source here; an engine failure (unreachable, timed out) passes through,
    // so that it is handled as for the first call of the string and is not taken for a fault of the text.
    if (deadline.aborted) return rest({ text: ports.text, improved: false, notFull: true });
    throw error;
  }
  // Placeholders survive over the whole string, or the string keeps its source text altogether.
  if (!ports.placeholders(result.text)) return rest({ text: ports.text, improved: false, notFull: true });
  return rest({ text: result.text, improved: false, notFull: result.kept.length > 0 });
}
