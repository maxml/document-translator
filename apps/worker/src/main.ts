// First import: the crash handlers are in place before any library that registers its own can load.
import './crash-handlers';
import { createDbClient } from '@document-translator/db';
import { assertDeadlines, loadDeadlines } from '@document-translator/config';
import { createQueue, QueueError } from '@document-translator/queue';
import type { HandlerEntry, HeldAttempt, Queue } from '@document-translator/queue';
import { bindFencedWrite, currentGateway } from './llm/context';
import { workerHandlers } from './generated/handlers';
import { workerStartupHooks } from './generated/startup-hooks';
import { startRuntime } from './runtime';
import { registerTranslateStages } from '@document-translator/translate';
import { setTranslateDeps } from './translate/context';
import { buildTranslateDeps } from './translate/deps';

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
  // Deadline check runs first, errors propagate unchanged
  const deadlines = loadDeadlines(process.env);
  const kinds = [...new Set(handlers.map((entry) => entry.module.kind))];
  assertDeadlines(deadlines, kinds, { pages: 3 });
  assertDeadlines(deadlines, kinds, { pages: deadlines.base.PAGE_CEILING });
  const db = createDbClient({ url: options.databaseUrl });
  let queue: Queue;
  let runtime: { stop(): Promise<void> } | undefined;

  try {
    queue = createQueue({ db, databaseUrl: options.databaseUrl, handlers, deadlines });
  } catch (error) {
    try {
      await db.$disconnect();
    } catch {}
    throw error;
  }

  try {
    // The gateway writes its ledger rows through the queue's fenced write, so a stale attempt cannot reserve or settle.
    bindFencedWrite((held, fn, writeOptions) => queue.fencedWrite(held as HeldAttempt, fn, writeOptions));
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
    // The real translation handlers need their dependencies before the first fetch; a caller that passes its own
    // handlers has no use for them.
    if (options.handlers === undefined) {
      setTranslateDeps(registerTranslateStages(await buildTranslateDeps({
        db, queue, deadlines, env: process.env, gateway: currentGateway(),
      })));
    }
    await queue.start({ work: false });
    runtime = startRuntime({ queue, db, handlers, deadlines });
  } catch (error) {
    try {
      await runtime?.stop();
    } catch {}
    try {
      await queue.stop();
    } catch {}
    try {
      await db.$disconnect();
    } catch {}
    throw error;
  }

  const running = runtime;
  const onTerm = (): void => {
    void running.stop().then(() => process.exit(0));
  };
  // `on`, not `once`: the listener stays while the release runs. A library that also listens for SIGTERM and exits
  // the process when it is the only listener left (the OpenAI Agents SDK's tracing does, process.exit(0) after its
  // own clean-up) would otherwise end the worker before the item in hand is released. A repeated signal is harmless:
  // stop() returns the same promise.
  process.on('SIGTERM', onTerm);

  const stop = async (): Promise<void> => {
    let failed = false;
    let firstError: unknown;
    process.off('SIGTERM', onTerm);
    try {
      await running.stop();
    } catch {}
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
