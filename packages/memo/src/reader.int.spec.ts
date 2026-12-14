import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  setupMemoEnv,
  teardownMemoEnv,
  makeRequest,
  openMemo,
  flowDeps,
  spawnChild,
} from '../test/memo-helpers';
import { runCaller, readCalls } from '../test/caller-flow';
import { createFakeEngine } from '../../engine/src/fake-engine';

describe('memo reader', () => {
  let env!: Awaited<ReturnType<typeof setupMemoEnv>>;

  beforeAll(async () => {
    env = await setupMemoEnv();
  });
  afterAll(async () => {
    await teardownMemoEnv(env);
  });

  it('a hit after a restart makes no engine call and counts the hit', async () => {
    const req = makeRequest();
    let stubBefore = 0;
    let callsBefore = 0;
    const h1 = openMemo(env);
    const f1 = createFakeEngine();
    let firstText = '';
    let firstKey = '';
    try {
      const first = await runCaller({ ...flowDeps(env, h1), engine: f1 }, req, {
        itemId: 'x',
        retryCount: 0,
      });
      expect(first.kind).toBe('claimed');
      expect(f1.calls.length).toBe(1);
      if (first.kind !== 'claimed') throw new Error('expected claim');
      firstText = first.text;
      firstKey = (first.claim as { key: string }).key;
    } finally {
      await h1.close();
    }
    // Baselines are taken after the first (claiming) caller: the second read must add nothing.
    stubBefore = env.stub.count('/translate');
    callsBefore = readCalls(env.callLog).length;

    await env.admin.query(
      `UPDATE translation_memo SET last_hit_at = '2020-01-01T00:00:00Z' WHERE key = $1`,
      [firstKey],
    );
    const beforeRow = await env.admin.query(
      `SELECT hit_count FROM translation_memo WHERE key = $1`,
      [firstKey],
    );
    const before = Number(beforeRow.rows[0].hit_count);
    const h2 = openMemo(env);
    const f2 = createFakeEngine();
    try {
      const second = await runCaller({ ...flowDeps(env, h2), engine: f2 }, req, {
        itemId: 'x',
        retryCount: 0,
      });
      expect(second.kind).toBe('hit');
      expect(second.text).toBe(firstText);
      expect(f2.calls.length).toBe(0);
      expect(await runCaller({ ...flowDeps(env, h2), engine: f2 }, req, { itemId: 'x', retryCount: 0 })).toMatchObject({ kind: 'hit' });
      expect(await runCaller({ ...flowDeps(env, h2), engine: f2 }, req, { itemId: 'x', retryCount: 0 })).toMatchObject({ kind: 'hit' });
      const afterRow = await env.admin.query(
        `SELECT hit_count, last_hit_at > now() - interval '60 seconds' AS recent FROM translation_memo WHERE key = $1`,
        [firstKey],
      );
      expect(Number(afterRow.rows[0].hit_count)).toBe(before + 3);
      expect(afterRow.rows[0].recent).toBe(true);
      expect(readCalls(env.callLog).length - callsBefore).toBe(0);
      expect(env.stub.count('/translate') - stubBefore).toBe(0);
    } finally {
      await h2.close();
    }
  });

  it('a hit after a real process restart reads what another process stored', async () => {
    const req = makeRequest();
    const stubBefore = env.stub.count('/translate');
    const callsBefore = readCalls(env.callLog).length;
    const child = spawnChild(env, 'write', {
      request: req,
      who: { itemId: 'x', retryCount: 0 },
    });
    const done = await child.next('done');
    expect(done.kind).toBe('claimed');
    expect(done.text).toBe('uk: ' + req.text);
    expect(await child.exited).toBe(0);
    const beforeRow = await env.admin.query(
      `SELECT hit_count FROM translation_memo WHERE text = $1`,
      [`uk: ${req.text}`],
    );
    const before = Number(beforeRow.rows[0].hit_count);
    const handle = openMemo(env);
    try {
      const hit = await handle.memo.lookupOrClaim(req, { itemId: 'x', retryCount: 0 });
      expect(hit.status).toBe('hit');
      expect(hit.text).toBe('uk: ' + req.text);
      const afterRow = await env.admin.query(
        `SELECT hit_count FROM translation_memo WHERE text = $1`,
        [`uk: ${req.text}`],
      );
      expect(Number(afterRow.rows[0].hit_count)).toBe(before + 1);
    } finally {
      await handle.close();
    }
    expect(env.stub.count('/translate') - stubBefore).toBe(1);
    expect(readCalls(env.callLog).length - callsBefore).toBe(1);
  });

  it('the memo tables hold no account or job id', async () => {
    const result = await env.admin.query(
      `SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name IN ('translation_memo', 'translation_memo_claim')`,
    );
    const columns: { table_name: string; column_name: string }[] = result.rows;
    const memoColumns = columns.filter((column: { table_name: string }) => column.table_name === 'translation_memo').map((column: { column_name: string }) => column.column_name);
    const claimColumns = columns.filter((column: { table_name: string }) => column.table_name === 'translation_memo_claim').map((column: { column_name: string }) => column.column_name);
    expect(memoColumns).toEqual(expect.arrayContaining(['key', 'text', 'hit_count', 'last_hit_at']));
    expect(claimColumns).toEqual(expect.arrayContaining(['key', 'claim_id', 'item_id', 'retry_count', 'lease_expires_at']));
    expect(columns.some((column: { column_name: string }) => /account|job|user|owner/i.test(column.column_name))).toBe(false);
  });

  it('the app role cannot change the tables', async () => {
    const handle = openMemo(env);
    const app = handle.app;
    const beforeResult = await env.admin.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'translation_memo' ORDER BY ordinal_position`,
    );
    const beforeColumns = beforeResult.rows.map((row: { column_name: string }) => row.column_name);
    try {
      const refused = /must be owner|permission denied/i;
      await expect(app.$executeRawUnsafe('ALTER TABLE translation_memo ADD COLUMN extra_c int')).rejects.toThrow(refused);
      await expect(app.$executeRawUnsafe('ALTER TABLE translation_memo_claim ADD COLUMN extra_c int')).rejects.toThrow(refused);
      await expect(app.$executeRawUnsafe('DROP TABLE translation_memo_claim')).rejects.toThrow(refused);
      const afterResult = await env.admin.query(
        `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'translation_memo' ORDER BY ordinal_position`,
      );
      const afterColumns = afterResult.rows.map((row: { column_name: string }) => row.column_name);
      expect(afterColumns).toEqual(beforeColumns);
      const exists = await env.admin.query(
        `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1`,
        ['translation_memo_claim'],
      );
      expect(Number(exists.rows[0].n)).toBe(1);
      const control = await app.$queryRawUnsafe('SELECT count(*)::int AS n FROM translation_memo');
      expect(control).toHaveLength(1);
    } finally {
      await handle.close();
    }
  });
});
