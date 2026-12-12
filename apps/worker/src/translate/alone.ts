/**
 * Finds the text an engine was lost on. An engine that dies takes down every call in flight, so a loss says something
 * about a text only when that text was alone with the engine. A text whose call was lost is a suspect: its next call
 * waits for the running ones, runs alone, and holds new ones back for that one call. An innocent text then passes and is
 * cleared; the text that breaks the engine is lost alone, and only that loss is blamed on its document.
 *
 * It sees the calls of this worker, which is the only one in the compose file.
 */
export class AloneGate {
  private running = 0;
  private exclusive = false;
  private losses = 0;
  private readonly queue: Array<{ alone: boolean; start: () => void }> = [];
  private readonly suspects = new Set<string>();

  constructor(private readonly maxSuspects = 10_000) {}

  /**
   * Runs one engine call for the text named by `key`. `isLost` says whether a failure lost the engine at work; `blame`
   * is told whether the text was alone when that happened.
   */
  async run<T>(key: string, signal: AbortSignal, call: () => Promise<T>, isLost: (error: unknown) => boolean, blame: (error: unknown, alone: boolean) => void): Promise<T> {
    const alone = this.suspects.has(key);
    await this.enter(alone, signal);
    const lossesBefore = this.losses;
    try {
      const result = await call();
      this.suspects.delete(key);
      return result;
    } catch (error) {
      if (isLost(error)) {
        // Company is a call still running, or one that was lost while this one ran.
        blame(error, this.running === 1 && this.losses === lossesBefore);
        this.losses += 1;
        if (this.suspects.size < this.maxSuspects) this.suspects.add(key);
      }
      throw error;
    } finally {
      this.running -= 1;
      if (alone) this.exclusive = false;
      this.next();
    }
  }

  private enter(alone: boolean, signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason);
      const entry = {
        alone,
        start: (): void => {
          signal.removeEventListener('abort', onAbort);
          this.running += 1;
          this.exclusive = alone;
          resolve();
        },
      };
      const onAbort = (): void => {
        this.queue.splice(this.queue.indexOf(entry), 1);
        reject(signal.reason);
        this.next();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.queue.push(entry);
      this.next();
    });
  }

  /** Starts the calls at the head of the queue, in order, so a suspect that waits is not passed by new calls. */
  private next(): void {
    for (let head = this.queue[0]; head !== undefined; head = this.queue[0]) {
      if (this.exclusive || (head.alone && this.running > 0)) return;
      this.queue.shift();
      head.start();
    }
  }
}
