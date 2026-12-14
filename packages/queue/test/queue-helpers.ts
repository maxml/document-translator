import type { Client } from 'pg';
import { connect, migratedDatabase } from '../../db/test/helpers/database';
import type { TestDb } from '../../db/test/helpers/database';
import { insertJobAt, insertDocument, insertUnit } from '../../db/test/helpers/rows';
import { createDbClient } from '../../db/src';
import { loadDeadlines } from '../../config/src';
import { declareStages } from '../../ledger/test/ledger-helpers';

export { errCode, race } from '../../ledger/test/ledger-helpers';

// Loaded lazily so a missing production package fails only the calling test.
export function queueModule(): any {
  return require('../src');
}

export function testingEntry(): any {
  return require('../testing');
}

export interface QueueEnv {
  db: TestDb;
  app: any;
  admin: Client;
  queue: any;
  deadlines: any;
  calls: Array<{ kind: string; held: any; signal: AbortSignal }>;
}

export function fixtureHandlers(kinds: string[], calls?: QueueEnv['calls']): any[] {
  return kinds.map((kind) => ({
    id: kind,
    path: 'apps/worker/src/' + kind + '/handler.ts',
    module: {
      kind,
      deadline: 30,
      handle: async (held: any, signal: AbortSignal) => {
        calls?.push({ kind, held, signal });
      },
    },
  }));
}

export interface SetupOptions {
  poolSize?: number;
  deadlineEnv?: Record<string, string>;
  kinds?: string[];
  start?: boolean;
}

async function quietly(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch {
    // best-effort cleanup
  }
}

export async function setupQueueEnv(opts: SetupOptions = {}): Promise<QueueEnv> {
  let db: TestDb | undefined;
  let app: any;
  let admin: Client | undefined;
  let queue: any;
  try {
    db = await migratedDatabase();
    app = createDbClient({ url: db.appUrl, poolSize: opts.poolSize ?? 20 });
    admin = await connect(db.migratorUrl);
    declareStages();
    const deadlines = loadDeadlines(opts.deadlineEnv ?? {});
    const calls: QueueEnv['calls'] = [];
    queue = queueModule().createQueue({
      db: app,
      databaseUrl: db.appUrl,
      handlers: fixtureHandlers(opts.kinds ?? ['prepare', 'unit', 'finalize'], calls),
      deadlines,
    });
    if (opts.start !== false) await queue.start({ work: false });
    return { db, app, admin, queue, deadlines, calls };
  } catch (error) {
    await quietly(() => queue?.stop());
    await quietly(() => app?.$disconnect());
    await quietly(() => admin?.end());
    await quietly(() => db?.drop());
    throw error;
  }
}

export async function teardownQueueEnv(env: QueueEnv | undefined): Promise<void> {
  if (!env) return;
  const steps: Array<() => unknown> = [
    () => env.queue.stop(),
    () => env.app.$disconnect(),
    () => env.admin.end(),
    () => env.db.drop(),
  ];
  let failed = false;
  let first: unknown;
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      if (!failed) {
        failed = true;
        first = error;
      }
    }
  }
  if (failed) throw first;
}

export interface Seed { jobId: string; documentId: string; unitIds: string[] }

export async function seedJob(
  env: QueueEnv,
  opts: { units?: number; unitsComplete?: boolean; state?: string } = {},
): Promise<Seed> {
  const jobId = await insertJobAt(env.admin, opts.state ?? 'running');
  const documentId = await insertDocument(env.admin, jobId);
  const unitIds: string[] = [];
  for (let position = 0; position < (opts.units ?? 2); position++) {
    unitIds.push(await insertUnit(env.admin, documentId, position));
  }
  if (opts.unitsComplete === true) {
    await env.admin.query('UPDATE documents SET units_complete = true WHERE id = $1', [documentId]);
  }
  return { jobId, documentId, unitIds };
}

export function enqueueIn(
  env: QueueEnv,
  item: { kind: string; data: object },
): Promise<{ created: boolean; itemId: string | null }> {
  return env.app.$transaction((tx: any) => env.queue.enqueue(tx, item), {
    timeout: 30000,
    maxWait: 30000,
  });
}

export function enqueueUnit(env: QueueEnv, seed: Seed, index: number, stage = 'translate') {
  return enqueueIn(env, {
    kind: 'unit',
    data: { jobId: seed.jobId, unitId: seed.unitIds[index], stage },
  });
}

export async function itemRows(
  env: QueueEnv,
  kind: string,
  jobId?: string,
): Promise<Array<{ id: string; name: string; state: string; retry_count: number; singleton_key: string | null; data: any }>> {
  const params: string[] = [kind];
  let sql = 'SELECT id, name, state, retry_count, singleton_key, data FROM pgboss.job WHERE name = $1';
  if (jobId !== undefined) {
    params.push(jobId);
    sql += " AND data->>'jobId' = $2";
  }
  sql += ' ORDER BY created_on, id';
  return (await env.admin.query(sql, params)).rows;
}

export async function fetchHeld(env: QueueEnv, kind: string): Promise<any> {
  const held = await env.queue.fetch(kind);
  if (held == null) throw new Error('no item to fetch for ' + kind);
  return held;
}

export function completeItem(env: QueueEnv, held: any): Promise<{ finalizeEnqueued: boolean }> {
  return env.queue.fencedWrite(held, (f: any) => env.queue.complete(f, held), { rows: 1 });
}

export async function unitState(env: QueueEnv, unitId: string): Promise<string> {
  return (await env.admin.query('SELECT state FROM units WHERE id = $1', [unitId])).rows[0].state;
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitFor<T>(
  read: () => Promise<T | undefined | null | false>,
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + (opts.timeoutMs ?? 30000);
  const interval = opts.intervalMs ?? 250;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error('waitFor timed out');
    await sleep(interval);
  }
}

export function writeBlock(documentId: string, position = 0): (f: any) => Promise<void> {
  return async (f: any) => {
    await f.$executeRaw`INSERT INTO blocks (document_id, position, kind, source_text) VALUES (${documentId}::uuid, ${position}, 'paragraph', 'x')`;
  };
}

export async function blockCount(env: QueueEnv, documentId: string): Promise<number> {
  return (await env.admin.query('SELECT count(*)::int AS n FROM blocks WHERE document_id = $1', [documentId])).rows[0].n;
}

export async function rejection(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}
