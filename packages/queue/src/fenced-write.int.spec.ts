import {
  blockCount, completeItem, enqueueUnit, errCode, fetchHeld, itemRows, rejection,
  seedJob, setupQueueEnv, teardownQueueEnv, testingEntry, waitFor, writeBlock,
} from '../test/queue-helpers';
import { createDbClient } from '../../db/src';
import { fixtureHandlers, queueModule } from '../test/queue-helpers';

jest.setTimeout(120_000);

function staleCaseFor(env: any) {
  return async function staleCase(held: any, seed: any, expectedCurrent: number | null) {
    const err: any = await rejection(
      env.queue.fencedWrite(held, writeBlock(seed.documentId), { rows: 1 }),
    );
    expect(errCode(err)).toBe('stale_attempt');
    expect(err.heldRetryCount).toBe(held.retryCount);
    expect(err.currentRetryCount).toBe(expectedCurrent);
    expect(err.itemId).toBe(held.itemId);
    expect(await blockCount(env, seed.documentId)).toBe(0);
  };
}

async function withBoss(env: any, run: (boss: any) => Promise<void>) {
  const { PgBoss } = require('pg-boss'); // loaded here so a missing library fails only these tests
  const boss = new PgBoss({
    connectionString: env.db.appUrl, migrate: false, supervise: false, schedule: false,
  });
  await boss.start();
  try {
    await run(boss);
  } finally {
    await boss.stop({ graceful: false });
  }
}

describe('fenced writes', () => {
  let env: any;
  let seed: any;
  let held: any;
  let staleCase: ReturnType<typeof staleCaseFor>;

  beforeAll(async () => {
    env = await setupQueueEnv({ poolSize: 10 });
    staleCase = staleCaseFor(env);
  });
  afterAll(async () => {
    await teardownQueueEnv(env);
  });
  beforeEach(async () => {
    // Clean state per test: an item an earlier test left in 'retry' or 'created' would be fetched first (FIFO).
    await env.admin.query("DELETE FROM pgboss.job WHERE name = 'unit'");
    seed = await seedJob(env, { units: 1 });
    await enqueueUnit(env, seed, 0);
    held = await fetchHeld(env, 'unit');
  });

  it('a write under the attempt that is held commits and returns the value of fn', async () => {
    const result = await env.queue.fencedWrite(held, async (f: any) => {
      await writeBlock(seed.documentId)(f);
      return 42;
    }, { rows: 1 });
    expect(result).toBe(42);
    expect(await blockCount(env, seed.documentId)).toBe(1);
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows[0].state).toBe('active');
  });

  it('the fenced transaction runs at READ COMMITTED even when the database default is stricter', async () => {
    await env.admin.query(`ALTER DATABASE "${env.db.name}" SET default_transaction_isolation = 'serializable'`);
    const small: any = createDbClient({ url: env.db.appUrl, poolSize: 1 }); // new connections read the new default
    const q2: any = queueModule().createQueue({ db: small, databaseUrl: env.db.appUrl, handlers: fixtureHandlers(['unit']), deadlines: env.deadlines });
    await q2.start({ work: false });
    try {
      const level = await q2.fencedWrite(held, async (f: any) => (await f.$queryRaw`SHOW transaction_isolation`)[0].transaction_isolation, { rows: 0 });
      expect(level).toBe('read committed');
    } finally {
      await q2.stop();
      await small.$disconnect();
      await env.admin.query(`ALTER DATABASE "${env.db.name}" RESET default_transaction_isolation`);
    }
  });

  it('a write after the item was completed is refused with both attempts named and nothing committed', async () => {
    await completeItem(env, held);
    await staleCase(held, seed, held.retryCount);
  });

  it('a write after the library failed the item is refused', async () => {
    await withBoss(env, async (boss: any) => {
      await boss.fail(held.kind, held.itemId);
    });
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(['failed', 'retry']).toContain(rows[0].state);
    await staleCase(held, seed, held.retryCount);
  });

  it('a write after the library cancelled the item is refused', async () => {
    await withBoss(env, async (boss: any) => {
      await boss.cancel(held.kind, held.itemId);
    });
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows[0].state).toBe('cancelled');
    await staleCase(held, seed, held.retryCount);
  });

  it('a write on an item that waits for retry is refused', async () => {
    await env.admin.query("UPDATE pgboss.job SET state = 'retry' WHERE id = $1", [held.itemId]);
    await staleCase(held, seed, held.retryCount);
  });

  it('a write for an item that does not exist is refused with no current attempt', async () => {
    held = {
      itemId: '00000000-0000-4000-8000-000000000000',
      kind: 'unit', retryCount: 0, data: {},
    };
    await staleCase(held, seed, null);
  });

  it('an error thrown by fn is rethrown unchanged and its writes roll back', async () => {
    const boom = new TypeError('boom');
    const err = await rejection(env.queue.fencedWrite(held, async (f: any) => {
      await writeBlock(seed.documentId)(f);
      throw boom;
    }, { rows: 1 }));
    expect(err).toBe(boom);
    expect(await blockCount(env, seed.documentId)).toBe(0);
  });

  it('the completion function refuses a transaction that is not a fenced one', async () => {
    await rejection(env.app.$transaction((tx: any) => env.queue.complete(tx, held)));
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows[0].state).toBe('active');
  });
});

describe('fenced writes after attempt expiry', () => {
  let env: any;
  let seed: any;
  let held: any;
  let staleCase: ReturnType<typeof staleCaseFor>;

  beforeAll(async () => {
    env = await setupQueueEnv({
      deadlineEnv: { QUEUE_EXPIRY_S: '2', QUEUE_SUPERVISION_INTERVAL_S: '1' },
    });
    staleCase = staleCaseFor(env);
  });
  afterAll(async () => {
    await teardownQueueEnv(env);
  });
  beforeEach(async () => {
    await env.admin.query("DELETE FROM pgboss.job WHERE name = 'unit'"); // clean state per test
    seed = await seedJob(env, { units: 1 });
    await enqueueUnit(env, seed, 0);
    held = await fetchHeld(env, 'unit');
  });

  async function refetch() {
    return waitFor(() => env.queue.fetch('unit'), {
      timeoutMs: 45000, intervalMs: 500,
    });
  }

  it('a write under the first attempt is refused after the item was fetched again at a higher retry count', async () => {
    const held0 = held;
    const held1 = await refetch();
    expect(held1.itemId).toBe(held0.itemId);
    expect(held1.retryCount).toBeGreaterThan(held0.retryCount);
    await staleCase(held0, seed, held1.retryCount);
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows[0]).toMatchObject({ state: 'active', retry_count: held1.retryCount });
    await env.queue.fencedWrite(held1, writeBlock(seed.documentId), { rows: 1 });
    expect(await blockCount(env, seed.documentId)).toBe(1);
    await completeItem(env, held1); // leave no active item that expires into the next test
  });

  it('the completion function requires exactly one row for its own attempt', async () => {
    const held0 = held;
    const held1 = await refetch();
    expect(held1.retryCount).toBeGreaterThan(held0.retryCount);
    const err = await rejection(env.app.$transaction((tx: any) =>
      env.queue.complete(testingEntry().makeFencedTx(tx), held0),
    ));
    expect(errCode(err)).toBe('stale_attempt');
    let rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows[0]).toMatchObject({ state: 'active', retry_count: held1.retryCount });
    await completeItem(env, held1);
    rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows[0].state).toBe('completed');
  });
});
