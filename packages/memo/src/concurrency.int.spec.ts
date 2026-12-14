import {
  flowDeps, idleInTransaction, killRecorded, ledgerCounts, makeRequest, memoRows,
  openMemo, setupMemoEnv, sleep, spawnChild, teardownMemoEnv, within,
} from '../test/memo-helpers';
import { readCalls, runCaller } from '../test/caller-flow';

type Env = Awaited<ReturnType<typeof setupMemoEnv>>;
type Handle = Awaited<ReturnType<typeof openMemo>>;
type Child = Awaited<ReturnType<typeof spawnChild>>;
type Result = { kind: string; text: string; claim?: { key: string } };
type Row = { key: string };

const actor = (itemId: string) => ({ itemId, retryCount: 0 });

async function eventCount(env: Env): Promise<number> {
  const res = await env.admin.query(
    'select count(*)::int as n from ledger_events where job_id = $1',
    [env.jobId],
  );
  return res.rows[0].n;
}

async function snapshot(env: Env) {
  const rows: Row[] = await memoRows(env);
  return {
    rows: rows.length,
    keys: new Set(rows.map((r) => r.key)),
    translate: env.stub.count('/translate') as number,
    calls: (await readCalls(env.callLog)).length as number,
    events: await eventCount(env),
  };
}
type Snap = Awaited<ReturnType<typeof snapshot>>;

async function expectOneClaim(env: Env, before: Snap, results: Result[], core: string, total: number) {
  expect(results).toHaveLength(total);
  expect(results.filter((r) => r.kind === 'claimed')).toHaveLength(1);
  expect(results.filter((r) => r.kind === 'hit')).toHaveLength(total - 1);
  for (const r of results) expect(r.text).toBe('uk: ' + core);
  expect(env.stub.count('/translate') - before.translate).toBe(1);
  expect((await readCalls(env.callLog)).length - before.calls).toBe(1);
  const rows: Row[] = await memoRows(env);
  const fresh = rows.filter((r) => !before.keys.has(r.key));
  expect(fresh).toHaveLength(1);
  const key = results.find((r) => r.claim)?.claim?.key ?? fresh[0].key;
  expect(key).toBe(fresh[0].key);
  expect(await ledgerCounts(env, key)).toEqual({ reserved: 1, settled: 1 });
  expect((await eventCount(env)) - before.events).toBe(2);
  expect(await memoRows(env, key)).toHaveLength(1);
}

describe('memo concurrency', () => {
  let env: Env;

  beforeAll(async () => {
    env = await setupMemoEnv();
  });

  afterAll(async () => {
    await teardownMemoEnv(env);
  });

  it('fifty identical requests across two processes give one claim and forty-nine hits', async () => {
    const req = makeRequest();
    const before = await snapshot(env);
    let handle: Handle | undefined;
    let child: Child | undefined;
    let childExited = false;
    let mine: Result[] = [];
    let theirs: Result[] = [];
    try {
      handle = await openMemo(env);
      child = await spawnChild(env, 'burst', {
        request: req, who: actor('child'), count: 25, delayMs: 1500,
      });
      const mark = () => {
        childExited = true;
      };
      child.exited.then(mark, mark);
      await child.next('ready');
      const deps = flowDeps(env, handle);
      const parent = Promise.all(
        Array.from({ length: 25 }, (_, i) =>
          runCaller(deps, req, actor('p-' + i), { delayMs: 1500 }),
        ),
      );
      child.send('go');
      const [p, done] = await within(
        Promise.all([parent, child.next('burst-done')]),
        90000,
        'burst',
      );
      mine = p;
      theirs = done.results;
    } finally {
      if (child) {
        if (!childExited) {
          try {
            killRecorded(child.recorded);
          } catch {
            // the child already left
          }
        }
        await child.exited.catch(() => undefined);
      }
      if (handle) await handle.close();
    }
    expect(mine).toHaveLength(25);
    expect(theirs).toHaveLength(25);
    await expectOneClaim(env, before, [...mine, ...theirs], req.text, 50);
  }, 120000);

  it('fifty identical requests in one process give one claim and forty-nine hits', async () => {
    const req = makeRequest();
    const before = await snapshot(env);
    const handle = await openMemo(env);
    try {
      const deps = flowDeps(env, handle);
      const callers = Array.from({ length: 50 }, (_, i) =>
        runCaller(deps, req, actor('s-' + i), { delayMs: 1000 }),
      );
      const results = await within(Promise.all(callers), 60000, 'callers');
      await expectOneClaim(env, before, results, req.text, 50);
    } finally {
      await handle.close();
    }
  }, 90000);

  it('waiting requests hold no connection and no transaction while the engine call is in flight', async () => {
    const req = makeRequest();
    const before = await snapshot(env);
    const handle = await openMemo(env, { poolSize: 4 });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    try {
      const deps = flowDeps(env, handle);
      const callers = Array.from({ length: 30 }, (_, i) =>
        runCaller(deps, req, actor('w-' + i), { gate }),
      );
      await sleep(1500);
      expect(await idleInTransaction(env)).toBe(0);
      expect(env.stub.count('/translate') - before.translate).toBe(0);
      expect((await readCalls(env.callLog)).length - before.calls).toBe(1);
      release();
      const results: Result[] = await within(Promise.all(callers), 40000, 'callers');
      expect(results.filter((r) => r.kind === 'claimed')).toHaveLength(1);
      expect(results.filter((r) => r.kind === 'hit')).toHaveLength(29);
      expect(env.stub.count('/translate') - before.translate).toBe(1);
    } finally {
      release();
      await handle.close();
    }
  }, 60000);

  it('different texts are claimed independently at the same time', async () => {
    const reqs = Array.from({ length: 8 }, () => makeRequest());
    const before = await snapshot(env);
    const handle = await openMemo(env);
    try {
      const deps = flowDeps(env, handle);
      const jobs = reqs.flatMap((req, r) =>
        Array.from({ length: 4 }, (_, i) =>
          runCaller(deps, req, actor('d-' + r + '-' + i), { delayMs: 500 }).then(
            (res: Result) => ({ core: req.text, res }),
          ),
        ),
      );
      const all = await within(Promise.all(jobs), 60000, 'callers');
      expect(all.filter((x) => x.res.kind === 'claimed')).toHaveLength(8);
      expect(all.filter((x) => x.res.kind === 'hit')).toHaveLength(24);
      for (const req of reqs) {
        const group = all.filter((x) => x.core === req.text);
        expect(group).toHaveLength(4);
        expect(group.filter((x) => x.res.kind === 'claimed')).toHaveLength(1);
        for (const x of group) expect(x.res.text).toBe('uk: ' + req.text);
      }
      expect(env.stub.count('/translate') - before.translate).toBe(8);
      expect((await memoRows(env)).length - before.rows).toBe(8);
    } finally {
      await handle.close();
    }
  }, 90000);
});
