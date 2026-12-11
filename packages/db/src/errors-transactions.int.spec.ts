import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import * as path from 'node:path';
import type { Client } from 'pg';
import { connect, loadDb, migratedDatabase } from '../test/helpers/database';
import { repoRoot } from '../test/helpers/env';
import { ensureAccount } from '../test/helpers/rows';

type DbClient = ReturnType<Awaited<ReturnType<typeof loadDb>>['createDbClient']>;
type TestDb = Awaited<ReturnType<typeof migratedDatabase>>;
const OPTS = { timeout: 10_000, maxWait: 4_000 };

const data = (over: Record<string, unknown> = {}) => ({
  accountId: randomUUID(),
  idempotencyKey: randomUUID(),
  uploadContentHash: createHash('sha256').update(randomUUID()).digest('hex'),
  state: 'received',
  sourceLanguage: 'en',
  sourceLanguageOrigin: 'user',
  targetLanguage: 'uk',
  deadlineAt: new Date(Date.now() + 3_600_000),
  ...over,
});

async function grab(fn: () => Promise<unknown>): Promise<unknown> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to reject, but it resolved');
}
const codeOf = (error: unknown) => (error as { code?: unknown }).code;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === 'test' ? [] : walk(full);
    return e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [full] : [];
  });
}

function callsOf(src: string): string[] {
  const calls: string[] = [];
  for (let at = src.indexOf('$transaction('); at !== -1; at = src.indexOf('$transaction(', at + 1)) {
    let depth = 0;
    let end = at + '$transaction'.length;
    for (; end < src.length; end++) {
      if (src[end] === '(') depth++;
      else if (src[end] === ')' && --depth === 0) break;
    }
    calls.push(src.slice(at, end + 1));
  }
  return calls;
}

describe('database errors and transactions', () => {
  let db: TestDb;
  let mig: Client;
  const opened: DbClient[] = [];

  beforeAll(async () => {
    db = await migratedDatabase();
    mig = await connect(db.migratorUrl);
  }, 60_000);

  afterAll(async () => {
    await Promise.allSettled(opened.map((c) => c.$disconnect()));
    await mig?.end();
    await db?.drop();
  }, 60_000);

  async function open(poolSize?: number): Promise<DbClient> {
    const { createDbClient } = await loadDb();
    const client = createDbClient(poolSize === undefined ? { url: db.appUrl } : { url: db.appUrl, poolSize });
    opened.push(client);
    return client;
  }

  async function burst(client: DbClient) {
    const started = Date.now();
    let max = 0;
    let sampling = true;
    const sampler = (async () => {
      while (sampling) {
        const res = await mig.query(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND usename = 'app'",
        );
        max = Math.max(max, res.rows[0].n);
        await sleep(25);
      }
    })();
    const results = await Promise.allSettled(
      Array.from({ length: 50 }, () =>
        client.$transaction(async (tx) => {
          const row = data();
          await ensureAccount(mig, row.accountId);
          const job = await tx.job.create({ data: row });
          await tx.$queryRaw`SELECT pg_sleep(0.3)`;
          return job.id as string;
        }, OPTS),
      ),
    );
    sampling = false;
    await sampler;
    const ids = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    const stored = await mig.query('SELECT count(*)::int AS n FROM jobs WHERE id = ANY($1::uuid[])', [ids]);
    return { results, max, stored: stored.rows[0].n as number, ms: Date.now() - started };
  }

  it('a transaction held past its timeout is recognised by name', async () => {
    const { transientDatabaseError } = await loadDb();
    const client = await open();
    try {
      const error = await grab(() =>
        client.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT pg_sleep(2)`;
        }, { timeout: 500, maxWait: 4_000 }),
      );
      expect(codeOf(error)).toBe('P2028');
      expect(transientDatabaseError(error)).toBe('fenced_write_timeout');
    } finally {
      await client.$disconnect();
    }
  });

  it('a wait for a connection past its limit is recognised by name', async () => {
    const { transientDatabaseError } = await loadDb();
    const client = await open(1);
    let release: () => void = () => undefined;
    let holder: Promise<unknown> = Promise.resolve();
    try {
      let running: () => void = () => undefined;
      const started = new Promise<void>((resolve) => (running = resolve));
      const released = new Promise<void>((resolve) => (release = resolve));
      holder = client.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1`;
        running();
        await released;
      }, OPTS);
      await Promise.race([started, holder]);
      const error = await grab(() =>
        client.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT 1`;
        }, { timeout: 5_000, maxWait: 300 }),
      );
      expect(codeOf(error)).toBe('P2028');
      const name = transientDatabaseError(error);
      expect(name).toBe('connection_wait_timeout');
      expect(name).not.toBe('fenced_write_timeout');
      release();
      await holder;
      await expect(client.$queryRaw`SELECT 1 AS one`).resolves.toHaveLength(1);
    } finally {
      release();
      await holder.catch(() => undefined);
      await client.$disconnect();
    }
  });

  it('any other error is not a transient database error', async () => {
    const { transientDatabaseError } = await loadDb();
    const client = await open();
    try {
      const payload = data();
      await ensureAccount(mig, payload.accountId);
      await client.job.create({ data: payload });
      const unique = await grab(() => client.job.create({ data: payload }));
      const check = await grab(() => client.job.create({ data: data({ state: 'bogus' }) }));
      expect(codeOf(unique)).not.toBe('P2028');
      expect(codeOf(check)).not.toBe('P2028');
      for (const error of [unique, check, new Error('x'), null, undefined, 'P2028', {}]) {
        expect(transientDatabaseError(error)).toBeUndefined();
      }
    } finally {
      await client.$disconnect();
    }
  });

  it('a 6 second transaction given a timeout of 10 seconds commits', async () => {
    const client = await open();
    try {
      const id = await client.$transaction(async (tx) => {
        const row = data();
        await ensureAccount(mig, row.accountId);
        const j = await tx.job.create({ data: row });
        await tx.$queryRaw`SELECT pg_sleep(6)`;
        await tx.job.update({ where: { id: j.id }, data: { improvedBlocks: 5 } });
        return j.id as string;
      }, OPTS);
      const row = await mig.query('SELECT improved_blocks FROM jobs WHERE id = $1', [id]);
      expect(row.rows).toHaveLength(1);
      expect(row.rows[0].improved_blocks).toBe(5);
    } finally {
      await client.$disconnect();
    }
  }, 30_000);

  it('the pool has the configured explicit size', async () => {
    const { DB_POOL_SIZE } = await loadDb();
    expect(Number.isInteger(DB_POOL_SIZE)).toBe(true);
    expect(DB_POOL_SIZE).toBeGreaterThanOrEqual(2);
    expect(DB_POOL_SIZE).toBeLessThanOrEqual(100);
    const client = await open();
    try {
      const run = await burst(client);
      expect(run.results.filter((r) => r.status === 'fulfilled')).toHaveLength(50);
      expect(run.stored).toBe(50);
      expect(run.max).toBe(DB_POOL_SIZE);
    } finally {
      await client.$disconnect();
    }
  }, 60_000);

  it('fifty concurrent transactions that each hold 300 ms all commit', async () => {
    const client = await open();
    try {
      const run = await burst(client);
      expect(run.results.filter((r) => r.status === 'fulfilled')).toHaveLength(50);
      expect(run.results.filter((r) => r.status === 'rejected')).toHaveLength(0);
      expect(run.stored).toBe(50);
      expect(run.ms).toBeLessThan(20_000);
    } finally {
      await client.$disconnect();
    }
  }, 60_000);

  it('every transaction in the package is opened with an explicit timeout and maxWait', () => {
    const root = path.join(repoRoot, 'packages/db/src');
    expect(existsSync(root)).toBe(true);
    const files = walk(root);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const bad = callsOf(readFileSync(file, 'utf8')).filter((c) => !c.includes('timeout') || !c.includes('maxWait'));
      expect({ file: path.relative(root, file), bad }).toEqual({ file: path.relative(root, file), bad: [] });
    }
  });
});
