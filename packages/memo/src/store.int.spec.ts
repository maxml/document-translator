import {
  setupMemoEnv,
  teardownMemoEnv,
  queueTesting,
  makeRequest,
  openMemo,
  inFenced,
  memoRows,
  claimRows,
  ledgerCounts,
} from '../test/memo-helpers';

class Rollback extends Error {}

const holder = { itemId: 'h1', retryCount: 0 };
const other = { itemId: 'h2', retryCount: 0 };

async function rejection(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error('promise resolved, a rejection was expected');
}

function req(tag: string) {
  return makeRequest({ text: `memo store ${tag}` });
}

function ledger() {
  return require('../../ledger/src');
}

describe('memo store and release', () => {
  let env: any;

  beforeAll(async () => {
    env = await setupMemoEnv();
  });

  afterAll(async () => {
    await teardownMemoEnv(env);
  });

  it('a released claim and a rolled-back store leave no entry', async () => {
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;

      const a = await memo.lookupOrClaim(req('a'), holder);
      expect(a.status).toBe('claimed');
      await memo.release(a.claim);
      expect(await memoRows(env, a.claim.key)).toEqual([]);
      expect(await claimRows(env, a.claim.key)).toEqual([]);
      const a2 = await memo.lookupOrClaim(req('a'), other);
      expect(a2.status).toBe('claimed');
      expect(a2.claim.id).not.toBe(a.claim.id);
      await memo.release(a2.claim);

      const b = await memo.lookupOrClaim(req('b'), holder);
      expect(b.status).toBe('claimed');
      const thrown = await rejection(
        app.$transaction(async (tx: any) => {
          await memo.store(queueTesting().makeFencedTx(tx), b.claim, 'uk: x');
          throw new Rollback();
        }),
      );
      expect(thrown).toBeInstanceOf(Rollback);
      expect(await memoRows(env, b.claim.key)).toEqual([]);
      const standing = await claimRows(env, b.claim.key);
      expect(standing).toHaveLength(1);
      expect(standing[0].claim_id).toBe(b.claim.id);
      await memo.release(b.claim);
      const b2 = await memo.lookupOrClaim(req('b'), other);
      expect(b2.status).toBe('claimed');
      await memo.release(b2.claim);

      const c = await memo.lookupOrClaim(req('c'), holder);
      expect(c.status).toBe('claimed');
      try {
        throw new Error('engine call failed');
      } catch {
        await memo.release(c.claim);
      }
      const c2 = await memo.lookupOrClaim(req('c'), other);
      expect(c2.status).toBe('claimed');
      await memo.release(c2.claim);
    } finally {
      await handle.close();
    }
  });

  it('a store through a plain transaction is refused and writes nothing', async () => {
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const r = await memo.lookupOrClaim(req('plain'), holder);
      expect(r.status).toBe('claimed');
      const err = await rejection(
        app.$transaction((tx: any) => memo.store(tx, r.claim, 'uk: y')),
      );
      expect(err.code).toBe('not_fenced');
      expect(await memoRows(env, r.claim.key)).toEqual([]);
      const rows = await claimRows(env, r.claim.key);
      expect(rows).toHaveLength(1);
      expect(rows[0].claim_id).toBe(r.claim.id);
      await memo.release(r.claim);
    } finally {
      await handle.close();
    }
  });

  it('a store under a released claim is refused', async () => {
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const r = await memo.lookupOrClaim(req('late'), holder);
      expect(r.status).toBe('claimed');
      await memo.release(r.claim);
      const err = await rejection(
        inFenced(app, (f: any) => memo.store(f, r.claim, 'late')),
      );
      expect(err.code).toBe('claim_lost');
      expect(await memoRows(env, r.claim.key)).toEqual([]);
    } finally {
      await handle.close();
    }
  });

  it('a store writes the entry and removes the claim in one commit', async () => {
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const r = await memo.lookupOrClaim(req('commit'), holder);
      expect(r.status).toBe('claimed');
      await inFenced(app, (f: any) => memo.store(f, r.claim, 'uk: done'));
      const rows = await memoRows(env, r.claim.key);
      expect(rows).toHaveLength(1);
      expect(rows[0].text).toBe('uk: done');
      expect(await claimRows(env, r.claim.key)).toEqual([]);
      const again = await memo.lookupOrClaim(req('commit'), other);
      expect(again.status).toBe('hit');
    } finally {
      await handle.close();
    }
  });

  it('the entry commits together with the settled ledger row or not at all', async () => {
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const led = ledger();
      const settleAndStore = async (f: any, claim: any, attempt: number) => {
        const id = { jobId: env.jobId, subjectId: claim.key, stage: 'engine' };
        await led.settle(f, { ...id, attempt, status: 'success' }, { prices: {} });
        await memo.store(f, claim, 'uk: z');
      };
      const reserveFor = async (claim: any) => {
        let attempt = 0;
        await inFenced(app, async (f: any) => {
          const id = { jobId: env.jobId, subjectId: claim.key, stage: 'engine' };
          const res = await led.reserve(f, {
            ...id,
            estimatedCostMicros: 0,
            capMicros: 1000000,
          });
          attempt = res.attempt;
        });
        return attempt;
      };

      const ok = await memo.lookupOrClaim(req('ledger-ok'), holder);
      expect(ok.status).toBe('claimed');
      const okAttempt = await reserveFor(ok.claim);
      await inFenced(app, (f: any) => settleAndStore(f, ok.claim, okAttempt));
      expect(await ledgerCounts(env, ok.claim.key)).toEqual({ reserved: 1, settled: 1 });
      expect(await memoRows(env, ok.claim.key)).toHaveLength(1);

      const bad = await memo.lookupOrClaim(req('ledger-bad'), holder);
      expect(bad.status).toBe('claimed');
      const badAttempt = await reserveFor(bad.claim);
      const err = await rejection(
        inFenced(app, async (f: any) => {
          await settleAndStore(f, bad.claim, badAttempt);
          throw new Rollback();
        }),
      );
      expect(err).toBeInstanceOf(Rollback);
      expect(await ledgerCounts(env, bad.claim.key)).toEqual({ reserved: 1, settled: 0 });
      expect(await memoRows(env, bad.claim.key)).toEqual([]);
      expect(await claimRows(env, bad.claim.key)).toHaveLength(1);
      await memo.release(bad.claim);
    } finally {
      await handle.close();
    }
  });

  it('a claim always has a lease and names the queue item and attempt of its holder', async () => {
    const handle = await openMemo(env);
    try {
      const { memo } = handle;
      const r = await memo.lookupOrClaim(req('lease'), { itemId: 'item-42', retryCount: 3 });
      expect(r.status).toBe('claimed');
      const rows = await claimRows(env, r.claim.key);
      expect(rows).toHaveLength(1);
      expect(rows[0].item_id).toBe('item-42');
      expect(rows[0].retry_count).toBe(3);
      const res = await env.admin.query(
        'SELECT extract(epoch FROM (lease_expires_at - now()))::float AS s FROM translation_memo_claim WHERE key = $1',
        [r.claim.key],
      );
      expect(res.rows[0].s).toBeGreaterThan(0);
      expect(res.rows[0].s).toBeLessThanOrEqual(env.leaseMs / 1000 + 1);
      await memo.release(r.claim);
    } finally {
      await handle.close();
    }
  });
});
