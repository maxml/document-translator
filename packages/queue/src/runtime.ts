import type { DbClient } from '@document-translator/db';
import type { Boss } from './boss';
import type { HandlerEntry, HeldAttempt } from './types';

export interface RuntimeDeps {
  boss: Boss;
  db: DbClient;
  handlers: readonly HandlerEntry[];
  completeTerminal(held: HeldAttempt): Promise<unknown>;
  heartbeatIntervalMs: number;
  pollIntervalMs: number;
  graceMs: number;
  onError?(error: unknown, held: HeldAttempt | null): void;
}

export interface Runtime {
  stop(): Promise<void>;
}

export function startRuntime(deps: RuntimeDeps): Runtime {
  let stopped = false;
  let stopPromise: Promise<void> | undefined;
  const controllers = new Set<AbortController>();
  const sleepers = new Set<() => void>();

  const report = (error: unknown, held: HeldAttempt | null): void => {
    try {
      deps.onError?.(error, held);
    } catch {
      // Error reporting must not stop a loop.
    }
  };

  const sleep = (): Promise<void> =>
    new Promise((resolve) => {
      let wake!: () => void;
      const timer = setTimeout(() => {
        sleepers.delete(wake);
        resolve();
      }, deps.pollIntervalMs);
      wake = () => {
        clearTimeout(timer);
        sleepers.delete(wake);
        resolve();
      };
      sleepers.add(wake);
    });

  const run = async (handler: HandlerEntry): Promise<void> => {
    const kind = handler.module.kind;
    while (!stopped) {
      let item: Awaited<ReturnType<Boss['fetch']>>;
      try {
        item = await deps.boss.fetch(kind);
      } catch (error) {
        report(error, null);
        if (stopped) {
          break;
        }
        await sleep();
        continue;
      }

      if (stopped) {
        break;
      }
      if (item === null) {
        await sleep();
        continue;
      }

      const held: HeldAttempt = {
        itemId: item.id,
        kind: item.name,
        retryCount: item.retryCount,
        data: item.data,
      };
      const controller = new AbortController();
      controllers.add(controller);
      const heartbeat = setInterval(() => {
        void deps.boss
          .touch(kind, held.itemId, held.retryCount)
          .catch((error) => report(error, held));
      }, deps.heartbeatIntervalMs);

      try {
        const jobId = held.data.jobId;
        if (
          typeof jobId === 'string' &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            jobId,
          )
        ) {
          const rows =
            await deps.db.$queryRaw<unknown>`SELECT state FROM jobs WHERE id = ${jobId}::uuid`;
          const first = Array.isArray(rows) ? rows[0] : undefined;
          let state: string | undefined;
          if (
            typeof first === 'object' &&
            first !== null &&
            'state' in first &&
            typeof first.state === 'string'
          ) {
            state = first.state;
          }

          if (
            state === 'succeeded' ||
            state === 'failed' ||
            state === 'cancelled'
          ) {
            await deps.completeTerminal(held);
          } else {
            await handler.module.handle(held, controller.signal);
          }
        } else {
          await handler.module.handle(held, controller.signal);
        }
      } catch (error) {
        report(error, held);
      } finally {
        clearInterval(heartbeat);
        controllers.delete(controller);
      }
    }
  };

  const loops = deps.handlers.map((handler) => run(handler));

  const stop = (): Promise<void> => {
    if (stopPromise !== undefined) {
      return stopPromise;
    }

    stopped = true;
    let resolveStop!: () => void;
    stopPromise = new Promise<void>((resolve) => {
      resolveStop = resolve;
    });

    for (const controller of controllers) {
      try {
        controller.abort();
      } catch {
        // Continue aborting other handlers.
      }
    }
    for (const wake of [...sleepers]) {
      wake();
    }

    void (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all(loops),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, Math.max(0, deps.graceMs));
          }),
        ]);
      } catch {
        // Stop must never reject.
      } finally {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        resolveStop();
      }
    })();

    return stopPromise;
  };

  return { stop };
}
