import { randomUUID } from 'node:crypto';
import { startAuthFixture, newAccount, insertJobFor, type AuthFixture } from './test-helpers';
import { createOwnedQueries } from './index';
import { insertDocument } from '../../db/test/helpers/rows';

type Account = { accountId: string; email: string; password: string };
type Settled = { ok: true; value: unknown } | { ok: false };

describe("another account's job is not found through any query", () => {
  let f: AuthFixture;
  let q: any;
  let names: string[];
  let A: Account;
  let B: Account;
  let jobA: string;
  let jobB: string;

  const text = (v: unknown) => JSON.stringify(v ?? null);
  async function settle(p: () => unknown): Promise<Settled> {
    try {
      return { ok: true, value: await p() };
    } catch {
      return { ok: false };
    }
  }
  const textOf = (s: Settled) => (s.ok ? text(s.value) : text(null));

  beforeAll(async () => {
    f = await startAuthFixture();
    A = await newAccount(f);
    B = await newAccount(f);
    jobA = await insertJobFor(f, A.accountId);
    jobB = await insertJobFor(f, B.accountId);
    await insertDocument(f.admin, jobA);
    await insertDocument(f.admin, jobB);
    for (let i = 0; i < 2; i++) {
      await f.admin.query("SELECT append_job_event($1, 'seen', '{}'::jsonb)", [jobA]);
    }
    if (typeof createOwnedQueries !== 'function') {
      throw new Error('createOwnedQueries is not exported as a function from ./index');
    }
    q = createOwnedQueries({ databaseUrl: f.db.appUrl });
    names = Object.keys(q).filter((k) => typeof q[k] === 'function' && k !== 'close');
  });

  afterAll(async () => {
    await q?.close();
    await f?.stop();
  });

  test('the query layer has at least the four queries', () => {
    for (const n of ['getJob', 'listJobs', 'listDocuments', 'listJobEvents']) expect(names).toContain(n);
    expect(names.length).toBeGreaterThanOrEqual(4);
  });

  test('the owner gets her own records through every query', async () => {
    for (const name of names) {
      const value: any = await q[name](A.accountId, jobA);
      expect(text(value)).toContain(jobA);
      if (name === 'getJob') expect(value).not.toBeNull();
      if (name === 'listDocuments' || name === 'listJobEvents') {
        expect(Array.isArray(value)).toBe(true);
        expect(value.length).toBeGreaterThan(0);
      }
    }
  });

  test('another account gets nothing through every query', async () => {
    for (const name of names) {
      const foreign = await settle(() => q[name](B.accountId, jobA));
      expect(textOf(foreign)).not.toContain(jobA);
      if (foreign.ok) {
        const missing = await settle(() => q[name](B.accountId, randomUUID()));
        expect(missing).toEqual(foreign);
      }
    }
    expect(await q.getJob(B.accountId, jobA)).toBeNull();
  });

  test("a list of one account never holds another account's job", async () => {
    const listA = text(await q.listJobs(A.accountId));
    const listB = text(await q.listJobs(B.accountId));
    expect(listA).toContain(jobA);
    expect(listA).not.toContain(jobB);
    expect(listB).toContain(jobB);
    expect(listB).not.toContain(jobA);
  });

  test.each([undefined, null, ''])('a missing account id rejects instead of widening the query (%p)', async (id) => {
    for (const name of names) {
      await expect(Promise.resolve().then(() => q[name](id, jobA))).rejects.toBeDefined();
    }
  });

  test.each([randomUUID(), "' OR '1'='1", '%', '00000000-0000-0000-0000-000000000000'])(
    'a hostile or unknown account id sees nothing (%p)',
    async (id) => {
      for (const name of names) {
        const r = await settle(() => q[name](id, jobA));
        expect(textOf(r)).not.toContain(jobA);
        expect(textOf(r)).not.toContain(jobB);
      }
    },
  );

  test('a call with the job id in the account position and nothing else finds nothing', async () => {
    for (const name of names.filter((n) => n !== 'listJobs')) {
      const r = await settle(() => q[name](jobA));
      expect(textOf(r)).not.toContain(jobA);
    }
  });
});
