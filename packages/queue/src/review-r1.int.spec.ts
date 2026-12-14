// Review round 1 of DT-021: failing tests for the reviewer's findings (database-backed).
import * as path from 'node:path';
import { spawn } from 'node:child_process';
import { connect, createTestDatabase } from '../../db/test/helpers/database';
import { createDbClient } from '../../db/src';
import {
  enqueueIn, enqueueUnit, errCode, fetchHeld, itemRows, queueModule, rejection, seedJob, setupQueueEnv, sleep, teardownQueueEnv,
} from '../test/queue-helpers';
import type { QueueEnv } from '../test/queue-helpers';

jest.setTimeout(120_000);

// A deadlines object whose base values are replaced; the queue reads only deadlines.base and the derived fenced values.
function withBase(deadlines: any, base: Record<string, number>): any {
  return { ...deadlines, base: { ...deadlines.base, ...base } };
}

function unitHandler(handle: (held: any, signal: AbortSignal) => Promise<void>): any[] {
  return [
    { id: 'unit', path: 'apps/worker/src/unit/handler.ts', module: { kind: 'unit', deadline: 30, handle } },
  ];
}

function enqueueWith(env: QueueEnv, queue: any, item: { kind: string; data: object }): Promise<{ created: boolean; itemId: string | null }> {
  return env.app.$transaction((tx: any) => queue.enqueue(tx, item), { timeout: 30000, maxWait: 30000 });
}

async function itemRow(env: QueueEnv, itemId: string): Promise<any> {
  return (await env.admin.query('SELECT state, retry_count, output FROM pgboss.job WHERE id = $1', [itemId])).rows[0];
}

const abortableSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });

describe('R1-F1 (A6): the runtime never installs or migrates the queue schema, even when its role could', () => {
  test('start against a database without the queue schema, as a role allowed to create schemas, fails and creates nothing', async () => {
    const db = await createTestDatabase('migrator'); // owned by migrator, no queue schema installed
    const admin = await connect(db.migratorUrl);
    const client: any = createDbClient({ url: db.migratorUrl, poolSize: 2 });
    const queue = queueModule().createQueue({
      db: client,
      databaseUrl: db.migratorUrl,
      handlers: unitHandler(async () => undefined),
    });
    try {
      let started = false;
      try {
        await queue.start({ work: false });
        started = true;
      } catch {
        // expected: schema migration is off, so a missing schema is an error
      }
      const schema = await admin.query("SELECT count(*)::int AS n FROM pg_namespace WHERE nspname = 'pgboss'");
      expect({ started, queueSchemas: schema.rows[0].n }).toEqual({ started: false, queueSchemas: 0 });
    } finally {
      await queue.stop().catch(() => undefined);
      await client.$disconnect().catch(() => undefined);
      await admin.end().catch(() => undefined);
      await db.drop();
    }
  });
});

describe('R1-F2: a live handler keeps its item past the queue expiry (ADR 0004: the heartbeat, not the expiry, ends a claim)', () => {
  let env: QueueEnv;
  beforeAll(async () => { env = await setupQueueEnv({ start: false }); });
  afterAll(async () => { await teardownQueueEnv(env); });

  test('a handler alive past QUEUE_EXPIRY_S keeps its item and is not handed to another worker', async () => {
    // The library refuses a heartbeat window under 10 s, so the scale is 12 s expiry and 10 s heartbeat (production: 60 and 15).
    const deadlines = withBase(env.deadlines, { QUEUE_EXPIRY_S: 12, QUEUE_HEARTBEAT_INTERVAL_S: 10, QUEUE_SUPERVISION_INTERVAL_S: 1 });
    let started = 0;
    const queue = queueModule().createQueue({
      db: env.app,
      databaseUrl: env.db.appUrl,
      handlers: unitHandler(async (_held, signal) => {
        started += 1;
        await abortableSleep(24000, signal);
      }),
      deadlines,
    });
    await queue.start();
    try {
      const seed = await seedJob(env, { units: 1 });
      const { itemId } = await enqueueWith(env, queue, { kind: 'unit', data: { jobId: seed.jobId, unitId: seed.unitIds[0], stage: 'translate' } });
      await sleep(19000); // the handler is still running: 19 s is past the 12 s expiry plus supervision
      const row = await itemRow(env, itemId!);
      expect({ handlerStarts: started, state: row.state, retryCount: row.retry_count, output: row.output })
        .toEqual({ handlerStarts: 1, state: 'active', retryCount: 0, output: null });
    } finally {
      await queue.stop();
    }
  });
});

describe('R1-F3: the claim is refreshed before the library declares it dead', () => {
  let env: QueueEnv;
  beforeAll(async () => { env = await setupQueueEnv({ start: false }); });
  afterAll(async () => { await teardownQueueEnv(env); });

  test('a live handler whose event loop is busy for one second never has a heartbeat older than the window the library fails it by', async () => {
    // Expiry long, supervision slow: only the heartbeat window matters. A second process watches the library's own predicate.
    // The library refuses a heartbeat window under 10 s: heartbeat interval 10 s.
    const deadlines = withBase(env.deadlines, { QUEUE_EXPIRY_S: 60, QUEUE_HEARTBEAT_INTERVAL_S: 10, QUEUE_SUPERVISION_INTERVAL_S: 30 });
    const queue = queueModule().createQueue({
      db: env.app,
      databaseUrl: env.db.appUrl,
      handlers: unitHandler(async (_held, signal) => {
        await abortableSleep(9500, signal);
        const until = Date.now() + 1000; // one second of synchronous work (a large parse) straddling the 10 s mark
        while (Date.now() < until) { /* busy */ }
        await abortableSleep(1500, signal);
      }),
      deadlines,
    });
    const pgModule = require.resolve('pg', { paths: [path.resolve(__dirname, '../../db')] });
    const watcher = `
      const { Client } = require(process.env.PG_MODULE);
      (async () => {
        const c = new Client({ connectionString: process.env.WATCH_URL });
        await c.connect();
        const end = Date.now() + Number(process.env.WATCH_MS);
        let stale = 0, active = 0;
        while (Date.now() < end) {
          const r = await c.query("SELECT count(*) FILTER (WHERE heartbeat_seconds IS NOT NULL AND heartbeat_on + heartbeat_seconds * interval '1s' < now())::int AS stale, count(*)::int AS active FROM pgboss.job WHERE name = 'unit' AND state = 'active'");
          stale += r.rows[0].stale; active += r.rows[0].active;
          await new Promise((res) => setTimeout(res, 10));
        }
        await c.end();
        process.stdout.write(JSON.stringify({ stale, active }));
      })().catch((e) => { process.stderr.write(String(e)); process.exit(2); });`;
    await queue.start();
    try {
      const seed = await seedJob(env, { units: 1 });
      await enqueueWith(env, queue, { kind: 'unit', data: { jobId: seed.jobId, unitId: seed.unitIds[0], stage: 'translate' } });
      const child = spawn(process.execPath, ['-e', watcher], {
        env: { PATH: process.env.PATH ?? '', PG_MODULE: pgModule, WATCH_URL: env.db.migratorUrl, WATCH_MS: '12500' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      const code: number | null = await new Promise((resolve) => child.on('exit', resolve));
      expect({ code, err }).toEqual({ code: 0, err: '' });
      const seen = JSON.parse(out);
      expect(seen.active).toBeGreaterThan(0); // the watcher saw the item held
      expect(seen.stale).toBe(0);
    } finally {
      await queue.stop();
    }
  });
});

describe('enqueue, completion and finalize', () => {
  let env: QueueEnv;
  beforeAll(async () => { env = await setupQueueEnv(); });
  afterAll(async () => { await teardownQueueEnv(env); });
  beforeEach(async () => { await env.admin.query('DELETE FROM pgboss.job'); });

  test('R1-F4: enqueue refuses a client that is not an open transaction and writes nothing', async () => {
    const seed = await seedJob(env, { units: 1 });
    const err = await rejection(env.queue.enqueue(env.app, { kind: 'unit', data: { jobId: seed.jobId, unitId: seed.unitIds[0], stage: 'translate' } }));
    expect(err).toBeInstanceOf(queueModule().QueueError);
    expect(await itemRows(env, 'unit', seed.jobId)).toHaveLength(0);
  });

  test('R1-F5 (A4): a next stage enqueued after the completion call in the same transaction still holds finalize back', async () => {
    const seed = await seedJob(env, { units: 1, unitsComplete: true });
    await enqueueUnit(env, seed, 0);
    const held = await fetchHeld(env, 'unit');
    await env.queue.fencedWrite(held, async (f: any) => {
      await env.queue.complete(f, held);
      await env.queue.enqueue(f, { kind: 'unit', data: { jobId: seed.jobId, unitId: seed.unitIds[0], stage: 'improve' } });
    }, { rows: 2 }).catch(() => undefined); // a fix may refuse this order; then nothing commits
    const finalize = await itemRows(env, 'finalize', seed.jobId);
    const improve = (await itemRows(env, 'unit', seed.jobId)).filter((r) => r.data.stage === 'improve' && r.state === 'created');
    expect({ finalize: finalize.length, queuedImprove: improve.length }).not.toEqual({ finalize: 1, queuedImprove: 1 });
  });

  // Conductor decision: only READ COMMITTED is supported (as the ledger); the property stays "no duplicate unit items".
  const enqueuePair = async (isolationLevel: 'RepeatableRead' | 'ReadCommitted') => {
    const seed = await seedJob(env, { units: 1 });
    const item = { kind: 'unit', data: { jobId: seed.jobId, unitId: seed.unitIds[0], stage: 'translate' } };
    let arrived = 0;
    let release!: () => void;
    const bothStarted = new Promise<void>((resolve) => { release = resolve; });
    const one = () => env.app.$transaction(async (tx: any) => {
      await tx.$queryRaw`SELECT 1`; // the snapshot of a REPEATABLE READ transaction is taken here
      arrived += 1;
      if (arrived === 2) release();
      await bothStarted;
      return env.queue.enqueue(tx, item);
    }, { isolationLevel, timeout: 30000, maxWait: 30000 });
    const results = await Promise.allSettled([one(), one()]);
    return { results, rows: await itemRows(env, 'unit', seed.jobId) };
  };

  test('R1-F12: two enqueues of one unit and stage at REPEATABLE READ are both refused and leave no item', async () => {
    const { results, rows } = await enqueuePair('RepeatableRead');
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(results.map((r: any) => errCode(r.reason))).toEqual(['isolation_not_supported', 'isolation_not_supported']);
    expect(rows).toHaveLength(0);
  });

  test('R1-F12: two enqueues of one unit and stage at READ COMMITTED leave exactly one item', async () => {
    const { results, rows } = await enqueuePair('ReadCommitted');
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(rows).toHaveLength(1);
  });

  test('R1-F6 (Must not): the public enqueue does not let a handler enqueue finalize while units are unfinished', async () => {
    const seed = await seedJob(env, { units: 2, unitsComplete: true });
    await enqueueUnit(env, seed, 0);
    await enqueueUnit(env, seed, 1);
    await enqueueIn(env, { kind: 'finalize', data: { jobId: seed.jobId } }).catch(() => undefined);
    expect(await itemRows(env, 'finalize', seed.jobId)).toHaveLength(0);
  });
});
