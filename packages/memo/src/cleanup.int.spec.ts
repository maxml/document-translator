import { spawn } from 'child_process';
import * as path from 'path';
import {
  flowDeps,
  makeRequest,
  memoRows,
  openMemo,
  setupMemoEnv,
  teardownMemoEnv,
} from '../test/memo-helpers';
import { runCaller } from '../test/caller-flow';

type Env = Awaited<ReturnType<typeof setupMemoEnv>>;
type Run = { code: number | null; stdout: string; stderr: string };
type Keyed = { key: string };

const repoRoot = path.resolve(__dirname, '../../..');

jest.setTimeout(180000);

async function seed(env: Env, count: number): Promise<string[]> {
  const handle = await openMemo(env);
  try {
    const deps = flowDeps(env, handle);
    const keys: string[] = [];
    for (let i = 0; i < count; i++) {
      const itemId = `cleanup-item-${i}`;
      const res = await runCaller(deps, makeRequest(), { itemId, retryCount: 0 });
      if (!res.claim) throw new Error('no claim for request ' + i);
      keys.push(res.claim.key);
    }
    return keys;
  } finally {
    await handle.close();
  }
}

function runCleanup(env: Env, args: string[]): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ['-r', '@swc-node/register', 'packages/memo/bin/cleanup.ts', ...args],
      { cwd: repoRoot, env: { ...process.env, NODE_OPTIONS: '', DATABASE_URL: env.db.appUrl } },
    );
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('cleanup timed out'));
    }, 60000);
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => {
      stderr += d;
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function setLastHit(env: Env, key: string, iso: string, hits?: number): Promise<void> {
  await env.admin.query(
    'UPDATE translation_memo SET last_hit_at = $2::timestamptz, hit_count = COALESCE($3::int, hit_count) WHERE key = $1',
    [key, iso, hits ?? null],
  );
}

function deletedCount(stdout: string): number {
  const lines = stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');
  const m = /^deleted (\d+)$/.exec(lines[lines.length - 1] ?? '');
  if (!m) throw new Error('no deleted line in: ' + stdout);
  return Number(m[1]);
}

const sortedKeys = (rows: Keyed[]): string[] => rows.map((r) => r.key).sort();
const byKey = (a: Keyed, b: Keyed): number => (a.key < b.key ? -1 : 1);

describe('memo cleanup', () => {
  let env: Env;

  beforeEach(async () => {
    env = await setupMemoEnv();
  });

  afterEach(async () => {
    await teardownMemoEnv(env);
  });

  it('cleanup removes rows by last use only', async () => {
    const cutoff = '2026-06-01T00:00:00.000Z';
    const keys = await seed(env, 5);
    await setLastHit(env, keys[0], '2025-01-01T00:00:00Z', 500);
    await setLastHit(env, keys[1], '2026-05-31T23:59:59Z', 0);
    await setLastHit(env, keys[2], cutoff, 0);
    await setLastHit(env, keys[3], '2026-06-01T00:00:01Z', 7);
    await setLastHit(env, keys[4], '2030-01-01T00:00:00Z', 0);
    const before = await memoRows(env);
    const res = await runCleanup(env, [`--before=${cutoff}`]);
    expect(res.code).toBe(0);
    expect(deletedCount(res.stdout)).toBe(2);
    const after = await memoRows(env);
    const kept = [keys[2], keys[3], keys[4]];
    expect(sortedKeys(after)).toEqual([...kept].sort());
    const expected = before.filter((r: Keyed) => kept.includes(r.key));
    expect([...after].sort(byKey)).toEqual([...expected].sort(byKey));
  });

  it('a cut-off in the past deletes nothing and one in the future deletes everything', async () => {
    await seed(env, 3);
    const past = await runCleanup(env, ['--before=2000-01-01']);
    expect(past.code).toBe(0);
    expect(deletedCount(past.stdout)).toBe(0);
    expect((await memoRows(env)).length).toBe(3);

    const future = await runCleanup(env, ['--before=2999-01-01T00:00:00Z']);
    expect(future.code).toBe(0);
    expect(deletedCount(future.stdout)).toBe(3);
    expect(await memoRows(env)).toHaveLength(0);

    const again = await runCleanup(env, ['--before=2999-01-01T00:00:00Z']);
    expect(again.code).toBe(0);
    expect(deletedCount(again.stdout)).toBe(0);
  });

  it('a date without a time is accepted', async () => {
    const keys = await seed(env, 2);
    await setLastHit(env, keys[0], '2020-01-01T00:00:00Z');
    await setLastHit(env, keys[1], '2030-01-01T00:00:00Z');
    const res = await runCleanup(env, ['--before=2025-01-01']);
    expect(res.code).toBe(0);
    expect(deletedCount(res.stdout)).toBe(1);
    expect(sortedKeys(await memoRows(env))).toEqual([keys[1]]);
  });

  it('a missing or invalid date exits 2 and deletes nothing', async () => {
    await seed(env, 2);
    const variants: string[][] = [[], ['--before='], ['--before=not-a-date'], ['--before=2026-13-45']];
    for (const args of variants) {
      const res = await runCleanup(env, args);
      expect(res.code).toBe(2);
      expect(res.stdout).not.toMatch(/^deleted /m);
      expect((await memoRows(env)).length).toBe(2);
    }
  });

  it('a cleanup leaves the claim rows of requests in flight alone', async () => {
    const handle = await openMemo(env);
    try {
      await handle.memo.lookupOrClaim(makeRequest(), { itemId: 'c1', retryCount: 0 });
      const claims = await env.admin.query('SELECT key FROM translation_memo_claim');
      expect(claims.rows).toHaveLength(1);
      const key = claims.rows[0].key;

      const res = await runCleanup(env, ['--before=2999-01-01']);
      expect(res.code).toBe(0);
      expect(deletedCount(res.stdout)).toBe(0);

      const left = await env.admin.query(
        'SELECT count(*)::int AS n FROM translation_memo_claim WHERE key = $1',
        [key],
      );
      expect(left.rows[0].n).toBe(1);
    } finally {
      await handle.close();
    }
  });
});
