import type { HeldAttempt } from '@document-translator/queue';
import type { NotSentReason } from '../pdf-bridge/repair';

/** What the bridge needs to know about the run a translator call belongs to. */
export interface RegisteredRun {
  held: HeldAttempt;
  jobId: string;
  source: string;
  target: string;
  /**
   * Strings the engine asked for that the bridge could not answer (an engine failure, a stale attempt, a thrown
   * error). The engine keeps the source text for such an occurrence and still writes a readable PDF, so the run is not
   * a result while this is not empty: the handler refuses to store the output and the item is delivered again. Nothing
   * clears it inside the run, because a later answer for the same text does not repair the occurrence that failed.
   */
  unresolved: Set<string>;
  /** Every non-empty string the engine asked for: the denominator of the low-confidence share. */
  asked: Set<string>;
  /** Strings answered with their source text on purpose (a refused translation): by text, so a repeat is not asked again. */
  retained: Set<string>;
  /**
   * Every text that left the bridge for the engine, by the text it asked for: all the run can vouch for in the output.
   * Only the listener writes it and only the verdict reads it. It is not `answers`, which holds fewer texts and decides
   * what a repeat of a string gets.
   */
  sent: Map<string, string>;
  /**
   * Strings answered with a text other than the engine's accepted answer (the source text, a sentence-by-sentence
   * translation, or a model repair), by source text: a repeat of the string gets the same answer, never a new ask.
   * A string that is in `retained` and has a text here was not fully translated.
   */
  answers: Map<string, string>;
  /** The strings of the run in the order they were first asked, and the text each was finally answered with. */
  order: string[];
  results: Map<string, string>;
  /** When the first flagged string of the run asked for a model repair; the run's repair time budget counts from here. */
  repairStartedAt: number | null;
  /**
   * The flagged strings that never reached the model, by text, with the reason (the run's repair window, no free slot,
   * a failed step). Only the bridge writes it, once per text; the end of the run reports it with the result.
   */
  notSent: Map<string, NotSentReason>;
}

/** A registry entry with nothing counted yet. */
export function newRun(base: Pick<RegisteredRun, 'held' | 'jobId' | 'source' | 'target'>): RegisteredRun {
  return {
    ...base, unresolved: new Set(), asked: new Set(), retained: new Set(), sent: new Map(), answers: new Map(), order: [], results: new Map(),
    repairStartedAt: null, notSent: new Map(),
  };
}

/**
 * The runs the handler of this worker has started, by run token. The handler adds its entry before it asks the engine
 * service for a run and removes it when the run ends, whatever the outcome. The bridge serves a call only for a token
 * found here, so a child left over from another attempt (or another worker) gets no answer.
 */
const runs = new Map<string, RegisteredRun>();

export const runRegistry = {
  add(token: string, run: RegisteredRun): void {
    runs.set(token, run);
  },
  remove(token: string): void {
    runs.delete(token);
  },
  get(token: string): RegisteredRun | undefined {
    return runs.get(token);
  },
  size(): number {
    return runs.size;
  },
};
