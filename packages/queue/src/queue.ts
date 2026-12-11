import { loadDeadlines } from '@document-translator/config';
import { createBoss } from './boss';
import { QueueError } from './errors';
import { enqueueItem } from './enqueue';
import { completeItem } from './complete';
import { fencedWrite } from './fence';
import { startRuntime } from './runtime';
import type { Queue, QueueOptions, HeldAttempt, HandlerEntry } from './types';

// Find kinds shared by several handlers; return them with the sorted paths.
function findDuplicates(handlers: readonly HandlerEntry[]): { kinds: string[]; paths: string[] } {
  const byKind = new Map<string, string[]>();
  for (const entry of handlers) {
    const list = byKind.get(entry.module.kind) ?? [];
    list.push(entry.path);
    byKind.set(entry.module.kind, list);
  }
  const kinds: string[] = [];
  const paths: string[] = [];
  for (const [kind, list] of byKind) {
    if (list.length > 1) {
      kinds.push(kind);
      paths.push(...list);
    }
  }
  return { kinds, paths: paths.sort() };
}

export function createQueue(options: QueueOptions): Queue {
  const deadlines = options.deadlines ?? loadDeadlines(process.env);
  const base = deadlines.base;
  const kinds = new Set<string>(options.handlers.map((entry) => entry.module.kind));
  const boss = createBoss(options.databaseUrl, {
    expireInSeconds: base.QUEUE_EXPIRY_S,
    heartbeatSeconds: base.QUEUE_HEARTBEAT_INTERVAL_S,
    superviseIntervalSeconds: base.QUEUE_SUPERVISION_INTERVAL_S,
  });
  const deps = { boss, kinds };
  let runtime: { stop(): Promise<void> } | null = null;

  return {
    async start(startOptions) {
      const dup = findDuplicates(options.handlers);
      if (dup.kinds.length > 0) {
        throw new QueueError('duplicate_kind', `duplicate handler kind: ${dup.kinds.join(', ')}`, { paths: dup.paths });
      }
      await boss.start([...kinds]);
      if (startOptions?.work === false || runtime !== null) return;
      runtime = startRuntime({
        boss,
        db: options.db,
        handlers: options.handlers,
        completeTerminal: (held) =>
          fencedWrite({ db: options.db, deadlines }, held, (f) => completeItem(deps, f, held), { rows: 1 }),
        heartbeatIntervalMs: base.QUEUE_HEARTBEAT_INTERVAL_S * 1000,
        pollIntervalMs: 250,
        graceMs: base.STOP_GRACE_PERIOD_S * 1000,
      });
    },
    async stop() {
      const running = runtime;
      runtime = null;
      try {
        if (running) await running.stop();
      } finally {
        await boss.stop();
      }
    },
    async fetch(kind): Promise<HeldAttempt | null> {
      const item = await boss.fetch(kind);
      if (item === null) return null;
      return { itemId: item.id, kind: item.name, retryCount: item.retryCount, data: item.data };
    },
    enqueue: (tx, item) => enqueueItem(deps, tx, item),
    complete: (fenced, held) => completeItem(deps, fenced, held),
    fencedWrite: (held, fn, opts) => fencedWrite({ db: options.db, deadlines }, held, fn, opts),
  };
}
