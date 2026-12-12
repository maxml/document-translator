import { randomUUID } from 'node:crypto';
import { loadDeadlines } from '@document-translator/config';
import type { HandlerEntry, HeldAttempt } from '@document-translator/queue';
import { workerHandlers } from '../generated/handlers';
import { runItem } from './item';
import type { ItemDeps } from './item';

// The property: a prepare item's timer is armed from the item's own data at once. Nothing a handler or a deadline
// function does can wait for the database or the translation dependencies before the watchdog exists.
describe('runItem arms the prepare deadline timer immediately', () => {
  afterEach(() => jest.useRealTimers());

  test('the item is aborted at the deadline its own size gives, with no translation dependencies and no lookup', async () => {
    jest.useFakeTimers();
    const deadlines = loadDeadlines(process.env);
    const bytes = 1000;
    const seconds = deadlines.prepareHandlerDeadlineTextS(bytes);
    expect(seconds).toBeLessThan(deadlines.prepareHandlerDeadlineTextS(deadlines.base.TEXT_FILE_CEILING_BYTES));

    // The real prepare entry, deadline included; only the handler body is replaced by one that waits for the signal.
    const real = workerHandlers.find((e) => e.module.kind === 'prepare')!;
    let signal: AbortSignal | undefined;
    const entry = {
      ...real,
      module: {
        kind: 'prepare',
        deadline: real.module.deadline,
        handle: (_held: HeldAttempt, s: AbortSignal) => {
          signal = s;
          return new Promise<void>((resolve) => s.addEventListener('abort', () => resolve()));
        },
      },
    } as unknown as HandlerEntry;

    // The only database call is the runtime's terminal check; no translation dependencies are set (the worker's
    // translateDeps() would throw), so a deadline that reached for them could not arm the timer.
    const tx = { $queryRaw: async () => [], $executeRaw: async () => 0 };
    const deps = {
      queue: { fencedWrite: async (_h: unknown, fn: (t: unknown) => unknown) => fn(tx), complete: async () => undefined },
      claims: { touch: async () => undefined },
      db: { $queryRaw: async () => [{ state: 'running' }] },
      deadlines,
      caps: { itemDeliveryCap: 100 },
      inflight: new Set(),
      isStopping: () => false,
      log: () => undefined,
      exit: jest.fn(),
    } as unknown as ItemDeps;
    const held: HeldAttempt = { itemId: randomUUID(), kind: 'prepare', retryCount: 0, data: { jobId: randomUUID(), bytes } };

    const running = runItem(deps, entry, held);
    await jest.advanceTimersByTimeAsync(0);
    expect(signal).toBeDefined();
    expect(signal!.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(seconds * 1000 - 1);
    expect(signal!.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(signal!.aborted).toBe(true);
    await jest.advanceTimersByTimeAsync(60_000);
    await running;
  });
});
