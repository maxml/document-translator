import type { HeldAttempt } from '@document-translator/queue';

/** What the bridge needs to know about the run a translator call belongs to. */
export interface RegisteredRun {
  held: HeldAttempt;
  jobId: string;
  source: string;
  target: string;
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
