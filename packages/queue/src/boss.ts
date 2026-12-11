import { PgBoss, fromPrisma, getConstructionPlans } from 'pg-boss';
import type { TxLike } from '@document-translator/ledger';

export const LIBRARY_SCHEMA = 'pgboss';

export interface BossItem {
  id: string;
  name: string;
  retryCount: number;
  data: Record<string, unknown>;
}

export interface BossTuning {
  expireInSeconds: number;
  heartbeatSeconds: number;
  superviseIntervalSeconds: number;
}

export interface Boss {
  start(kinds: readonly string[]): Promise<void>;
  stop(): Promise<void>;
  send(
    tx: TxLike,
    kind: string,
    data: Record<string, unknown>,
    singletonKey: string | null,
  ): Promise<string | null>;
  fetch(kind: string): Promise<BossItem | null>;
  complete(tx: TxLike, kind: string, id: string, retryCount: number): Promise<number>;
  touch(kind: string, id: string, retryCount: number): Promise<number>;
}

// Whole seconds, at least 1.
function secs(value: number): number {
  return Math.max(1, Math.ceil(value));
}

// Run library statements inside the caller's Prisma transaction.
function viaTx(tx: TxLike) {
  return fromPrisma(tx as unknown as Parameters<typeof fromPrisma>[0]);
}

export function constructionPlan(): string {
  return getConstructionPlans(LIBRARY_SCHEMA, { createSchema: true });
}

export function createBoss(databaseUrl: string, tuning: BossTuning): Boss {
  let instance: PgBoss | null = null;
  let startPromise: Promise<void> | null = null;
  let ready = false;

  function need(): PgBoss {
    if (instance === null || !ready) {
      throw new Error('queue library not started');
    }
    return instance;
  }

  async function doStart(kinds: readonly string[]): Promise<void> {
    const supervise = secs(tuning.superviseIntervalSeconds);
    const expire = secs(tuning.expireInSeconds);
    const heartbeat = secs(tuning.heartbeatSeconds);
    const boss = new PgBoss({
      connectionString: databaseUrl,
      migrate: false,
      supervise: true,
      schedule: false,
      superviseIntervalSeconds: supervise,
      monitorIntervalSeconds: supervise,
    });
    // Background library errors must not crash the process.
    boss.on('error', () => {});
    try {
      await boss.start();
      for (const kind of kinds) {
        await boss.createQueue(kind, {
          policy: 'standard',
          expireInSeconds: expire,
          retryLimit: 10,
          retryDelay: 0,
          ...(heartbeat < expire ? { heartbeatSeconds: heartbeat } : {}),
        });
      }
    } catch (err) {
      await boss.stop({ graceful: false, wait: true }).catch(() => {});
      throw err;
    }
    instance = boss;
    ready = true;
  }

  return {
    start(kinds) {
      if (startPromise === null) {
        startPromise = doStart(kinds).catch((err: unknown) => {
          startPromise = null;
          throw err;
        });
      }
      return startPromise;
    },
    async stop() {
      if (instance === null || !ready) return;
      ready = false;
      await instance.stop({ graceful: false, wait: true });
    },
    async send(tx, kind, data, singletonKey) {
      const boss = need();
      const db = viaTx(tx);
      const options = singletonKey === null ? { db } : { db, singletonKey };
      return boss.send(kind, data, options);
    },
    async fetch(kind) {
      const jobs = await need().fetch(kind, { includeMetadata: true });
      const job = jobs[0];
      if (!job) return null;
      return {
        id: job.id,
        name: job.name,
        retryCount: job.retryCount,
        data: job.data as Record<string, unknown>,
      };
    },
    async complete(tx, kind, id, retryCount) {
      const boss = need();
      const result = await boss.complete(kind, { id, retryCount }, null, { db: viaTx(tx) });
      return result.affected;
    },
    async touch(kind, id, retryCount) {
      const result = await need().touch(kind, { id, retryCount });
      return result.affected;
    },
  };
}
