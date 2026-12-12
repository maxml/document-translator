// Review round 1: properties the frozen tests leave open (against the throwaway PostgreSQL).
import { spawn } from 'child_process';
import * as path from 'path';
import {
  claimRows,
  flowDeps,
  inFenced,
  makeRequest,
  memoRows,
  openMemo,
  queueTesting,
  setupMemoEnv,
  sleep,
  teardownMemoEnv,
  track,
  within,
} from '../test/memo-helpers';
import { runCaller } from '../test/caller-flow';

type Env = Awaited<ReturnType<typeof setupMemoEnv>>;

const repoRoot = path.resolve(__dirname, '../../..');

jest.setTimeout(180000);

function code(err: unknown): unknown {
  return typeof err === 'object' && err !== null ? (err as { code?: unknown }).code : undefined;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (err) {
    return err;
  }
  throw new Error('promise resolved, a rejection was expected');
}

function runCleanup(env: Env, args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['-r', '@swc-node/register', 'packages/memo/bin/cleanup.ts', ...args], {
      cwd: repoRoot,
      env: { ...process.env, NODE_OPTIONS: '', DATABASE_URL: env.db.appUrl },
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('cleanup timed out'));
    }, 60000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (c) => { clearTimeout(timer); resolve({ code: c, stdout, stderr }); });
  });
}

async function seed(env: Env, count: number): Promise<string[]> {
  const handle = await openMemo(env);
  try {
    const deps = flowDeps(env, handle);
    const keys: string[] = [];
    for (let i = 0; i < count; i++) {
      const res = await runCaller(deps, makeRequest(), { itemId: `review-seed-${i}`, retryCount: 0 });
      if (!res.claim) throw new Error('no claim for seed ' + i);
      keys.push(res.claim.key);
    }
    return keys;
  } finally {
    await handle.close();
  }
}

describe('review r1 (database)', () => {
  let env: Env;

  beforeAll(async () => {
    env = await setupMemoEnv();
  });

  afterAll(async () => {
    await teardownMemoEnv(env);
  });

  it('a text with an unpaired surrogate never receives the stored answer of a different text', async () => {
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const a = makeRequest({ text: 'surrogate ' + String.fromCodePoint(0xd800) });
      const b = { ...a, text: 'surrogate ' + String.fromCodePoint(0xdc00) };
      let first: any;
      try {
        first = await memo.lookupOrClaim(a, { itemId: 'sa', retryCount: 0 });
      } catch (err) {
        // Refusing such text outright also closes the property.
        expect(code(err)).toBe('invalid_request');
        expect(code(await rejection(memo.lookupOrClaim(b, { itemId: 'sb', retryCount: 0 })))).toBe('invalid_request');
        return;
      }
      expect(first.status).toBe('claimed');
      await inFenced(app, (tx) => memo.store(tx, first.claim, 'ANSWER FOR A'));
      const second = await memo.lookupOrClaim(b, { itemId: 'sb', retryCount: 0 });
      expect(second).not.toEqual({ status: 'hit', text: 'ANSWER FOR A' });
      if (second.status === 'claimed') await memo.release(second.claim);
    } finally {
      await handle.close();
    }
  });

  it('a waiter whose request is aborted stops waiting and takes no claim', async () => {
    const handle = await openMemo(env);
    let waiter: ReturnType<typeof track> | undefined;
    try {
      const { memo } = handle;
      const request = makeRequest();
      const held = await memo.lookupOrClaim(request, { itemId: 'holder', retryCount: 0 });
      expect(held.status).toBe('claimed');
      const controller = new AbortController();
      waiter = track(memo.lookupOrClaim(request, { itemId: 'waiter', retryCount: 0 }, { signal: controller.signal }));
      await sleep(3 * env.pollMs);
      expect(waiter.isDone()).toBe(false);
      controller.abort();
      // The lease is 3 s; an aborted waiter must stop within a poll interval or two, long before it.
      const err = await rejection(within(waiter.promise, 4 * env.pollMs, 'aborted waiter'));
      expect(String((err as Error)?.message)).not.toMatch(/timed out: aborted waiter/);
      const rows = await claimRows(env, held.claim.key);
      expect(rows.map((r: any) => r.claim_id)).toEqual([held.claim.id]);
      await memo.release(held.claim);
    } finally {
      if (waiter) {
        const settled: any = await waiter.promise.catch(() => undefined);
        if (settled?.status === 'claimed') await handle.memo.release(settled.claim);
      }
      await handle.close();
    }
  });

  it('a store in a fenced REPEATABLE READ transaction is refused with isolation_not_supported and changes nothing', async () => {
    const handle = await openMemo(env);
    try {
      const { memo, app } = handle;
      const got = await memo.lookupOrClaim(makeRequest(), { itemId: 'iso', retryCount: 0 });
      expect(got.status).toBe('claimed');
      const err = await rejection(
        app.$transaction(
          (tx: any) => memo.store(queueTesting().makeFencedTx(tx), got.claim, 'uk: iso'),
          { isolationLevel: 'RepeatableRead', timeout: 30000, maxWait: 30000 },
        ),
      );
      expect(code(err)).toBe('isolation_not_supported');
      expect(await memoRows(env, got.claim.key)).toEqual([]);
      expect((await claimRows(env, got.claim.key)).map((r: any) => r.claim_id)).toEqual([got.claim.id]);
      await memo.release(got.claim);
    } finally {
      await handle.close();
    }
  });

  it('a caller that takes over a lapsed claim gets its own boundary whitespace back from store', async () => {
    const short = openMemo(env, { leaseMs: 300, pollMs: 50 });
    try {
      const { memo, app } = short;
      const base = makeRequest();
      const first = { ...base, text: '  ' + base.text + '  ' };
      const second = { ...base, text: '\t' + base.text + '\n\n' };
      const a = await memo.lookupOrClaim(first, { itemId: 'ws-a', retryCount: 0 });
      expect(a.status).toBe('claimed');
      await sleep(500);
      const b = await memo.lookupOrClaim(second, { itemId: 'ws-b', retryCount: 0 });
      expect(b.status).toBe('claimed');
      const stored = await inFenced(app, (tx) => memo.store(tx, b.claim, 'uk: ws'));
      expect(stored).toEqual({ text: '\tuk: ws\n\n' });
      const hit = await memo.lookupOrClaim(first, { itemId: 'ws-c', retryCount: 0 });
      expect(hit).toEqual({ status: 'hit', text: '  uk: ws  ' });
    } finally {
      await short.close();
    }
  });

  it('cleanup refuses a calendar date that does not exist and deletes nothing', async () => {
    await env.admin.query('DELETE FROM translation_memo');
    const keys = await seed(env, 2);
    await env.admin.query("UPDATE translation_memo SET last_hit_at = '2026-03-01T12:00:00Z' WHERE key = $1", [keys[0]]);
    await env.admin.query("UPDATE translation_memo SET last_hit_at = '2030-01-01T00:00:00Z' WHERE key = $1", [keys[1]]);
    const res = await runCleanup(env, ['--before=2026-02-30']);
    expect({ code: res.code, out: res.stdout.trim() }).toEqual({ code: 2, out: '' });
    expect((await memoRows(env)).map((r: any) => r.key).sort()).toEqual([...keys].sort());
  });

  it('cleanup compares with the cut-off exactly as given, including sub-millisecond digits', async () => {
    await env.admin.query('DELETE FROM translation_memo');
    const keys = await seed(env, 2);
    await env.admin.query("UPDATE translation_memo SET last_hit_at = '2026-01-01T00:00:00.000200Z' WHERE key = $1", [keys[0]]);
    await env.admin.query("UPDATE translation_memo SET last_hit_at = '2026-01-01T00:00:00.000800Z' WHERE key = $1", [keys[1]]);
    const res = await runCleanup(env, ['--before=2026-01-01T00:00:00.000500Z']);
    expect(res.code).toBe(0);
    expect(res.stdout.trim().split('\n').pop()).toBe('deleted 1');
    expect((await memoRows(env)).map((r: any) => r.key)).toEqual([keys[1]]);
  });
});
