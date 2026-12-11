// Test-support (not a test): a bounded, in-process rendezvous between concurrent clients of
// ONE test. The isolation scenarios run both clients inside one test file, so they never depend
// on how Jest assigns files to workers (the cross-file barrier it replaces waited for a peer
// file that Jest might queue behind other files for minutes).
//
// It cannot deadlock: every wait ends by one of three events, whichever comes first: all
// parties arrived (release), `abort` was called (a party failed before arriving: the others
// reject at once with the same error), or `timeoutMs` passed (reject, never hang).

export class Barrier {
  private arrived = 0;
  private settled = false;
  private readonly gate: Promise<void>;
  private release!: () => void;
  private reject!: (reason: Error) => void;
  private readonly timer: NodeJS.Timeout;

  constructor(
    private readonly parties: number,
    timeoutMs = 30_000,
  ) {
    if (!Number.isInteger(parties) || parties < 1) {
      throw new Error(`a barrier needs at least one party, got ${parties}`);
    }
    this.gate = new Promise<void>((resolve, reject) => {
      this.release = resolve;
      this.reject = reject;
    });
    // A rejection nobody awaits yet (abort before the first arrival) is not an unhandled one.
    this.gate.catch(() => undefined);
    this.timer = setTimeout(
      () =>
        this.fail(
          new Error(`barrier: ${this.arrived} of ${parties} arrived within ${timeoutMs} ms`),
        ),
      timeoutMs,
    );
  }

  /** Resolves when every party has arrived; rejects on abort or timeout. */
  arrive(): Promise<void> {
    if (!this.settled) {
      this.arrived += 1;
      if (this.arrived >= this.parties) {
        this.settled = true;
        clearTimeout(this.timer);
        this.release();
      }
    }
    return this.gate;
  }

  /** A party failed before it could arrive: release the others with its error. */
  abort(reason: Error): void {
    this.fail(reason);
  }

  private fail(reason: Error): void {
    if (this.settled) return;
    this.settled = true;
    clearTimeout(this.timer);
    this.reject(reason);
  }
}
