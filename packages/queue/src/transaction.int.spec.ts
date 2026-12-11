import {
  setupQueueEnv,
  teardownQueueEnv,
  seedJob,
  enqueueUnit,
  itemRows,
  fetchHeld,
  unitState,
} from '../test/queue-helpers';

class Rollback extends Error {
  readonly code = 'TEST_ROLLBACK';
}

const PRICES = { 'm-a': { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 6000000 } };

describe('queue transactions (integration)', () => {
  let env: any;
  beforeAll(async () => {
    env = await setupQueueEnv();
  });
  afterAll(async () => {
    await teardownQueueEnv(env);
  });
  beforeEach(async () => {
    await env.admin.query("DELETE FROM pgboss.job WHERE name = 'unit'");
  });

  const capture = async (fn: () => Promise<unknown>): Promise<any> => {
    try {
      await fn();
      return null;
    } catch (e) {
      return e;
    }
  };
  const unitItem = (seed: any, index: number, stage = 'translate') => ({
    kind: 'unit',
    data: { jobId: seed.jobId, unitId: seed.unitIds[index], stage },
  });
  const insertBlock = (tx: any, documentId: string, n: number) =>
    tx.$executeRaw`INSERT INTO blocks (document_id, position, kind, source_text) VALUES (${documentId}::uuid, ${n}, 'paragraph', 'x')`;
  const blockCount = async (documentId: string): Promise<number> => {
    const { rows } = await env.admin.query('SELECT count(*)::int AS n FROM blocks WHERE document_id = $1', [documentId]);
    return rows[0].n;
  };
  const ledgerEvents = async (jobId: string): Promise<string[]> => {
    const { rows } = await env.admin.query('SELECT event FROM ledger_events WHERE job_id = $1', [jobId]);
    return rows.map((r: any) => r.event as string).sort();
  };
  // ledger reserve + settle + complete, all on the fenced transaction
  const settleAndComplete = async (seed: any, held: any, f: any) => {
    const ledger: any = require('../../ledger/src');
    const base = { jobId: seed.jobId, subjectId: 'u-1', turnIndex: 0, stage: 'improve' };
    const { attempt } = await ledger.reserve(f, { ...base, estimatedCostMicros: 10, capMicros: 1000000 });
    const settle = { ...base, attempt, status: 'success', model: 'm-a', tokensIn: 5, tokensOut: 5 };
    await ledger.settle(f, settle, { prices: PRICES });
    await env.queue.complete(f, held);
  };
  const completeUnit = async (seed: any, doThrow: boolean) => {
    await enqueueUnit(env, seed, 0);
    const held = await fetchHeld(env, 'unit');
    const err = await capture(() =>
      env.queue.fencedWrite(held, async (f: any) => {
        await settleAndComplete(seed, held, f);
        if (doThrow) throw new Rollback();
      }, { rows: 3 }),
    );
    return { held, err };
  };

  it('an enqueue that is rolled back leaves no item and none of the caller rows', async () => {
    const seed = await seedJob(env);
    const err = await capture(() =>
      env.app.$transaction(async (tx: any) => {
        await insertBlock(tx, seed.documentId, 0);
        await env.queue.enqueue(tx, unitItem(seed, 0));
        throw new Rollback();
      }),
    );
    expect(err?.code).toBe('TEST_ROLLBACK');
    expect(await itemRows(env, 'unit', seed.jobId)).toHaveLength(0);
    expect(await blockCount(seed.documentId)).toBe(0);
    await env.app.$transaction(async (tx: any) => {
      await insertBlock(tx, seed.documentId, 0);
      await env.queue.enqueue(tx, unitItem(seed, 0));
    });
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('created');
    expect(await blockCount(seed.documentId)).toBe(1);
  });

  it('a completion that is rolled back leaves the item active, the unit pending and no settled ledger row', async () => {
    const seed = await seedJob(env, { units: 1 });
    const { held, err } = await completeUnit(seed, true);
    expect(err?.code).toBe('TEST_ROLLBACK');
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('active');
    expect(rows[0].retry_count).toBe(held.retryCount);
    expect(await unitState(env, seed.unitIds[0])).toBe('pending');
    expect(await ledgerEvents(seed.jobId)).toEqual([]);
  });

  it('a completion that commits writes the settled row, the unit state and the completed item together', async () => {
    const seed = await seedJob(env, { units: 1 });
    const { err } = await completeUnit(seed, false);
    expect(err).toBeNull();
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0].state).toBe('completed');
    expect(await unitState(env, seed.unitIds[0])).toBe('done');
    expect(await ledgerEvents(seed.jobId)).toEqual(['reserved', 'settled']);
  });

  it('the next-stage item enqueued with a completion rolls back with it', async () => {
    const run = async (seed: any, doThrow: boolean) => {
      await enqueueUnit(env, seed, 0);
      const held = await fetchHeld(env, 'unit');
      return capture(() =>
        env.queue.fencedWrite(held, async (f: any) => {
          await env.queue.enqueue(f, unitItem(seed, 0, 'improve'));
          await env.queue.complete(f, held);
          if (doThrow) throw new Rollback();
        }, { rows: 3 }),
      );
    };
    const rollbackSeed = await seedJob(env, { units: 1 });
    const err = await run(rollbackSeed, true);
    expect(err?.code).toBe('TEST_ROLLBACK');
    const rolled = await itemRows(env, 'unit', rollbackSeed.jobId);
    expect(rolled).toHaveLength(1);
    expect(rolled[0].state).toBe('active');
    const seed = await seedJob(env, { units: 1 });
    expect(await run(seed, false)).toBeNull();
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows).toHaveLength(2);
    const byStage = (s: string) => rows.find((r: any) => r.data.stage === s);
    expect(byStage('translate')?.state).toBe('completed');
    expect(byStage('improve')?.state).toBe('created');
  });

  it('an enqueue on a transaction that commits is visible only after the commit', async () => {
    const seed = await seedJob(env);
    let entered!: () => void;
    let release!: () => void;
    const inside = new Promise<void>((r) => { entered = r; });
    const gate = new Promise<void>((r) => { release = r; });
    const open = env.app.$transaction(async (tx: any) => {
      await env.queue.enqueue(tx, unitItem(seed, 0));
      entered();
      await gate;
    });
    await Promise.race([inside, open]);
    expect(await itemRows(env, 'unit', seed.jobId)).toHaveLength(0);
    release();
    await open;
    expect(await itemRows(env, 'unit', seed.jobId)).toHaveLength(1);
  });
});
