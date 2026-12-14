import type { Deadlines } from '@document-translator/config';
import type { DbClient } from '@document-translator/db';
import type { HandlerEntry, HeldAttempt, Queue } from '@document-translator/queue';
import { createClaims } from '@document-translator/queue/liveness';
import { loadCaps } from './caps';
import { formatLogLine } from './log-line';
import { releaseItem, runItem } from './item';
import type { InFlight, ItemDeps } from './item';
import { outageWaitS } from './outage';
import { startJobReaper } from './reaper/job-reaper';

export interface RuntimeOptions {
  queue: Queue;
  db: DbClient;
  handlers: readonly HandlerEntry[];
  deadlines: Deadlines;
  env?: Record<string, string | undefined>;
}

export interface Runtime {
  stop(): Promise<void>;
}

export function startRuntime(options: RuntimeOptions): Runtime {
  const { db, deadlines, queue } = options;
  const caps = loadCaps(options.env ?? process.env);
  const claims = createClaims({ db });
  const inflight = new Set<InFlight>();
  const wakeCallbacks = new Set<() => void>();
  let stopping = false;

  const log = (line: Record<string, unknown>): void => {
    process.stderr.write(formatLogLine(line, new Date()));
  };

  const deps: ItemDeps = {
    queue,
    claims,
    db,
    deadlines,
    caps,
    inflight,
    isStopping: () => stopping,
    log,
    exit: (code: number): void => {
      process.exit(code);
    },
  };

  const reaper = startJobReaper({
    db,
    intervalS: deadlines.base.QUEUE_SUPERVISION_INTERVAL_S,
    log,
  });

  const sleep = (ms = 250): Promise<void> => {
    if (stopping) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      const wake = (): void => {
        clearTimeout(timer);
        wakeCallbacks.delete(wake);
        resolve();
      };
      const timer = setTimeout(() => {
        wakeCallbacks.delete(wake);
        resolve();
      }, ms);
      wakeCallbacks.add(wake);
    });
  };

  const fetchLoop = async (entry: HandlerEntry): Promise<void> => {
    const kind = entry.module.kind;
    let outages = 0;
    while (!stopping) {
      let held: HeldAttempt | null;
      try {
        held = await queue.fetch(kind);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        log({ event: 'fetch_failed', kind, message });
        await sleep();
        continue;
      }

      if (held === null) {
        await sleep();
        continue;
      }

      if (stopping) {
        await releaseItem(
          deps,
          {
            held,
            controller: new AbortController(),
            ended: false,
            abortReason: null,
          },
          0,
        );
        return;
      }

      // While an engine is away every item of the kind would meet the same outage, so the loop itself waits: one
      // attempt per wait, however many items are queued, and no rush when the engine returns.
      const result = await runItem(deps, entry, held);
      if (result === 'outage') {
        outages += 1;
        await sleep(outageWaitS(outages, deadlines.base.QUEUE_SUPERVISION_INTERVAL_S) * 1000);
      } else if (result === 'lost') {
        // The engine was lost on this item, so it may still be working on it: one short wait, which does not grow with the
        // item's own waits, or a document that breaks the engine would hold up every other document for minutes.
        await sleep(deadlines.base.QUEUE_SUPERVISION_INTERVAL_S * 1000);
      } else {
        outages = 0;
      }
    }
  };

  const handlersByKind = new Map<string, HandlerEntry>();
  for (const entry of options.handlers) {
    if (!handlersByKind.has(entry.module.kind)) {
      handlersByKind.set(entry.module.kind, entry);
    }
  }

  const loops = Array.from(handlersByKind.values(), (entry) => fetchLoop(entry));

  let stopPromise: Promise<void> | null = null;
  const stop = (): Promise<void> => {
    if (stopPromise !== null) {
      return stopPromise;
    }

    stopping = true;
    reaper.stop();
    for (const wake of Array.from(wakeCallbacks)) {
      wake();
    }
    for (const item of inflight) {
      if (item.abortReason === null) {
        item.abortReason = 'shutdown';
        item.controller.abort();
      }
    }

    stopPromise = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all(loops),
          new Promise<void>((resolve) => {
            timer = setTimeout(
              resolve,
              deadlines.shutdownWindowS * 1000,
            );
          }),
        ]);
      } catch {
        // A failed loop must not block shutdown.
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
      }

      await Promise.all(
        Array.from(inflight).map(async (item) => {
          try {
            await releaseItem(deps, item, 0);
          } catch {
            // Release failures are swallowed during shutdown.
          }
        }),
      );
    })();

    return stopPromise;
  };

  return { stop };
}
