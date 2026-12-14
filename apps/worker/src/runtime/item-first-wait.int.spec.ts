import { randomUUID } from 'node:crypto';
import { loadDeadlines } from '@document-translator/config';
import type { HandlerEntry, HeldAttempt } from '@document-translator/queue';
import { workerHandlers } from '../generated/handlers';
import { runItem } from './item';
import type { ItemDeps } from './item';

// The property: runItem awaits nothing before its deadline is armed; every wait inside runItem, including database
// waits, ends by that deadline or by process termination, and prepare consumption recovers.
describe('runItem with a database whose first query never settles', () => {
  afterEach(() => jest.useRealTimers());

  test('the deadline is armed before the first query, the wait ends by it, and the item is released for the next delivery', async () => {
    jest.useFakeTimers();
    const deadlines = loadDeadlines(process.env);
    const bytes = 1000;
    const seconds = deadlines.prepareHandlerDeadlineTextS(bytes);

    const real = workerHandlers.find((e) => e.module.kind === 'prepare')!;
    const handle = jest.fn(async () => undefined);
    const entry = { ...real, module: { kind: 'prepare', deadline: real.module.deadline, handle } } as unknown as HandlerEntry;

    const queries: string[] = [];
    const writes: string[] = [];
    const tx = { $queryRaw: async () => [], $executeRaw: async () => 0 };
    const exit = jest.fn();
    const deps = {
      queue: {
        fencedWrite: async (_h: unknown, fn: (t: unknown) => unknown) => {
          writes.push('fenced');
          return fn(tx);
        },
        complete: async () => undefined,
      },
      claims: { touch: async () => undefined, release: async () => undefined },
      // Every query waits for a lock that is never given.
      db: { $queryRaw: () => { queries.push('query'); return new Promise<never>(() => undefined); } },
      deadlines,
      caps: { itemDeliveryCap: 100 },
      inflight: new Set(),
      isStopping: () => false,
      log: () => undefined,
      exit,
    } as unknown as ItemDeps;
    const held: HeldAttempt = { itemId: randomUUID(), kind: 'prepare', retryCount: 0, data: { jobId: randomUUID(), bytes } };

    let settled = false;
    const running = runItem(deps, entry, held).then(() => { settled = true; });
    await jest.advanceTimersByTimeAsync(0);
    // The terminal check is waiting on the database: the item cannot have finished yet.
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(seconds * 1000 - 1);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    // The deadline ended the wait: the failure was recorded and the item went back to the queue.
    await jest.advanceTimersByTimeAsync(deadlines.base.STOP_GRACE_PERIOD_S * 1000 + 5_000);
    // Checked before awaiting, so a runItem that hangs on the database fails here and does not wait for the test timeout.
    expect(settled).toBe(true);
    await running;
    expect(queries.length).toBeGreaterThan(0);
    expect(writes.length).toBeGreaterThan(0);
    expect(handle).not.toHaveBeenCalled();
    // The wait ended by the deadline, not by the process being taken down.
    expect(exit).not.toHaveBeenCalled();
  });
});
