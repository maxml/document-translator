import { createDbClient } from '@document-translator/db';
import { createQueue, QueueError } from '@document-translator/queue';
import type { HandlerEntry, Queue } from '@document-translator/queue';
import { workerHandlers } from './generated/handlers';
import { workerStartupHooks } from './generated/startup-hooks';

export interface StartupHookEntry {
  id: string;
  path: string;
  module: { order: number; run(): void | Promise<void> };
}

export interface StartWorkerOptions {
  databaseUrl: string;
  handlers?: readonly HandlerEntry[];
  hooks?: readonly StartupHookEntry[];
}

export interface RunningWorker {
  queue: Queue;
  stop(): Promise<void>;
}

export async function startWorker(options: StartWorkerOptions): Promise<RunningWorker> {
  const handlers: readonly HandlerEntry[] = options.handlers ?? workerHandlers;
  const hooks: readonly StartupHookEntry[] = options.hooks ?? workerStartupHooks;
  const db = createDbClient({ url: options.databaseUrl });
  let queue: Queue;

  try {
    queue = createQueue({ db, databaseUrl: options.databaseUrl, handlers });
  } catch (error) {
    try {
      await db.$disconnect();
    } catch {}
    throw error;
  }

  try {
    for (const hook of hooks) {
      try {
        await hook.module.run();
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unknown error';
        throw new QueueError(
          'startup_hook_failed',
          `Startup hook "${hook.path}" failed: ${message}`,
          { hook: hook.path, cause: error },
        );
      }
    }
    await queue.start();
  } catch (error) {
    try {
      await queue.stop();
    } catch {}
    try {
      await db.$disconnect();
    } catch {}
    throw error;
  }

  const stop = async (): Promise<void> => {
    let failed = false;
    let firstError: unknown;
    try {
      await queue.stop();
    } catch (error) {
      failed = true;
      firstError = error;
    }
    try {
      await db.$disconnect();
    } catch (error) {
      if (!failed) {
        failed = true;
        firstError = error;
      }
    }
    if (failed) throw firstError;
  };

  return { queue, stop };
}
