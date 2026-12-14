import { transientDatabaseError, createDbClient } from '../../db/src';
import { loadDeadlines } from '../../config/src';
import {
  setupQueueEnv,
  teardownQueueEnv,
  fixtureHandlers,
  queueModule,
  seedJob,
  enqueueUnit,
  fetchHeld,
  sleep,
  writeBlock,
  blockCount,
  rejection,
  errCode,
} from '../test/queue-helpers';

const KINDS = ['prepare', 'unit', 'finalize'];

async function singleConnectionQueue(env: any, deadlines: any = env.deadlines) {
  const small: any = createDbClient({ url: env.db.appUrl, poolSize: 1 });
  const q2: any = queueModule().createQueue({
    db: small,
    databaseUrl: env.db.appUrl,
    handlers: fixtureHandlers(KINDS),
    deadlines,
  });
  await q2.start({ work: false });
  return { small, q2 };
}

function occupy(small: any, ms: number): Promise<unknown> {
  const p: Promise<unknown> = small.$transaction(
    async (tx: any) => {
      await tx.$queryRaw`SELECT 1`;
      await sleep(ms);
    },
    { timeout: 30000, maxWait: 30000 },
  );
  p.catch(() => {});
  return p;
}

async function heldFor(env: any) {
  const seed = await seedJob(env, { units: 1 });
  await enqueueUnit(env, seed, 0);
  const held = await fetchHeld(env, 'unit');
  return { seed, held };
}

function counting() {
  const state = { calls: 0 };
  const fn = async (_f: any) => {
    state.calls += 1;
  };
  return { state, fn };
}

describe('fenced write limits', () => {
  let env: any;
  beforeAll(async () => {
    env = await setupQueueEnv({ poolSize: 10 });
  });
  afterAll(async () => {
    await teardownQueueEnv(env);
  });

  it('a write slower than the library default and faster than the configured timeout commits', async () => {
    const { seed, held } = await heldFor(env);
    await env.queue.fencedWrite(held, async (f: any) => {
      await writeBlock(seed.documentId)(f);
      await sleep(6500);
    }, { rows: 1 });
    expect(await blockCount(env, seed.documentId)).toBe(1);
  }, 30000);

  it('a write past the configured timeout fails by name and commits nothing', async () => {
    const timeoutMs = env.deadlines.fencedTransactionTimeoutS * 1000;
    const { seed, held } = await heldFor(env);
    const e: any = await rejection(
      env.queue.fencedWrite(held, async (f: any) => {
        await writeBlock(seed.documentId)(f);
        await sleep(timeoutMs + 1500);
      }, { rows: 1 }),
    );
    expect(errCode(e)).toBe('fenced_write_timeout');
    expect(transientDatabaseError(e.cause)).toBe('fenced_write_timeout');
    expect(await blockCount(env, seed.documentId)).toBe(0);
  }, 60000);

  it('a write that finds no free connection within the wait fails by name and commits nothing', async () => {
    const { small, q2 } = await singleConnectionQueue(env);
    let busy: Promise<unknown> = Promise.resolve();
    try {
      const { seed, held } = await heldFor(env);
      busy = occupy(small, 9000);
      await sleep(500);
      const started = Date.now();
      const e: any = await rejection(
        q2.fencedWrite(held, writeBlock(seed.documentId), { rows: 1 }),
      );
      const elapsed = Date.now() - started;
      expect(errCode(e)).toBe('connection_wait_timeout');
      expect(elapsed).toBeGreaterThanOrEqual(3500);
      expect(elapsed).toBeLessThan(8500);
      expect(transientDatabaseError(e.cause)).toBe('connection_wait_timeout');
      expect(await blockCount(env, seed.documentId)).toBe(0);
    } finally {
      await busy;
      await q2.stop();
      await small.$disconnect();
    }
  }, 60000);

  it('a batch above the limit is refused before a transaction opens', async () => {
    const { small, q2 } = await singleConnectionQueue(env);
    let busy: Promise<unknown> = Promise.resolve();
    try {
      const { seed, held } = await heldFor(env);
      const { state, fn } = counting();
      busy = occupy(small, 9000);
      await sleep(500);
      const started = Date.now();
      const e: any = await rejection(q2.fencedWrite(held, fn, { rows: 201 }));
      expect(errCode(e)).toBe('fenced_batch_too_large');
      expect(Date.now() - started).toBeLessThan(1500);
      expect(state.calls).toBe(0);
      expect(await blockCount(env, seed.documentId)).toBe(0);
    } finally {
      await busy;
      await q2.stop();
      await small.$disconnect();
    }
  }, 60000);

  it('a batch at the limit is accepted', async () => {
    const { seed, held } = await heldFor(env);
    await env.queue.fencedWrite(held, writeBlock(seed.documentId, 0), { rows: 200 });
    expect(await blockCount(env, seed.documentId)).toBe(1);
    await env.queue.fencedWrite(held, writeBlock(seed.documentId, 1), { rows: 0 });
    expect(await blockCount(env, seed.documentId)).toBe(2);
  });

  it('the limit follows the configured rows per transaction', async () => {
    const q: any = queueModule().createQueue({
      db: env.app,
      databaseUrl: env.db.appUrl,
      handlers: fixtureHandlers(KINDS),
      deadlines: loadDeadlines({ FENCED_TX_ROWS: '50' }),
    });
    await q.start({ work: false });
    try {
      const { seed, held } = await heldFor(env);
      await q.fencedWrite(held, writeBlock(seed.documentId), { rows: 50 });
      const e: any = await rejection(q.fencedWrite(held, writeBlock(seed.documentId, 1), { rows: 51 }));
      expect(errCode(e)).toBe('fenced_batch_too_large');
      expect(await blockCount(env, seed.documentId)).toBe(1);
    } finally {
      await q.stop();
    }
  });

  it('a row count that is not a count is refused and fn is not called', async () => {
    const { seed, held } = await heldFor(env);
    const { state, fn } = counting();
    for (const bad of [-1, 1.5, NaN, undefined]) {
      await rejection(env.queue.fencedWrite(held, fn, { rows: bad as any }));
    }
    expect(state.calls).toBe(0);
    expect(await blockCount(env, seed.documentId)).toBe(0);
  });
});
