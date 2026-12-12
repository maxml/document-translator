import type { HeldAttempt } from '@document-translator/queue';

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
  /** What left the bridge for the engine, by the text it asked for: the only text of the output the run can vouch for. */
  answers: Map<string, string>;
}

/** A registry entry with nothing counted yet. */
export function newRun(base: Pick<RegisteredRun, 'held' | 'jobId' | 'source' | 'target'>): RegisteredRun {
  return { ...base, unresolved: new Set(), asked: new Set(), retained: new Set(), answers: new Map() };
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
