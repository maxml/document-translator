import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { connect, loadDb, migratedDatabase } from '../test/helpers/database';
import { ensureAccount, insertJob } from '../test/helpers/rows';

type TestDb = Awaited<ReturnType<typeof migratedDatabase>>;
type DbClient = ReturnType<ReturnType<typeof loadDb>['createDbClient']>;
type Over = { accountId?: string; idempotencyKey?: string; state?: string };

const T = { timeout: 10000, maxWait: 4000 };

const data = (over: Over = {}) => ({
  accountId: randomUUID(),
  idempotencyKey: randomUUID(),
  uploadContentHash: randomUUID(),
  state: 'received',
  sourceLanguage: 'en',
  sourceLanguageOrigin: 'user',
  targetLanguage: 'uk',
  deadlineAt: new Date(Date.now() + 3600000),
  ...over,
});

async function grab(fn: () => Promise<unknown>): Promise<any> {
  try {
    await fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to reject');
}

describe('database error classification', () => {
  let db: TestDb;
  let mig: Client;
  let client: DbClient;

  const rawInsert = (accountId: string, key: string, state = 'received') =>
    client.$executeRaw`INSERT INTO jobs (account_id, idempotency_key, upload_content_hash, state, source_language, source_language_origin, target_language, deadline_at) VALUES (${accountId}::uuid, ${key}, ${randomUUID()}, ${state}, 'en', 'user', 'uk', ${new Date(Date.now() + 3600000)})`;

  const modelDuplicate = async () => {
    const first = data();
    await ensureAccount(mig, first.accountId);
    await client.job.create({ data: first });
    return grab(() => client.job.create({ data: data({ accountId: first.accountId, idempotencyKey: first.idempotencyKey }) }));
  };

  beforeAll(async () => {
    db = await migratedDatabase();
    mig = await connect(db.migratorUrl);
    client = loadDb().createDbClient({ url: db.appUrl });
  });

  afterAll(async () => {
    await client.$disconnect();
    await mig.end();
    await db.drop();
  });

  it('an idempotency key is unique per account', async () => {
    const app = await connect(db.appUrl);
    try {
      const accountId = await ensureAccount(app, randomUUID());
      const key = randomUUID();
      await insertJob(app, { account_id: accountId, idempotency_key: key });
      await expect(insertJob(app, { account_id: accountId, idempotency_key: key })).rejects.toMatchObject({ code: '23505' });
      await expect(insertJob(app, { account_id: await ensureAccount(app, randomUUID()), idempotency_key: key })).resolves.toBeDefined();
      await expect(insertJob(app, { account_id: accountId, idempotency_key: randomUUID() })).resolves.toBeDefined();
    } finally {
      await app.end();
    }
  });

  it('the violation is recognised with its constraint name from a model call and from a raw insert', async () => {
    const { uniqueViolation } = loadDb();
    const found = await mig.query(
      `SELECT i.relname AS name FROM pg_index x
       JOIN pg_class i ON i.oid = x.indexrelid
       WHERE x.indrelid = to_regclass('jobs') AND x.indisunique AND x.indnatts = 2
         AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a
              WHERE a.attrelid = x.indrelid AND a.attnum = ANY(x.indkey::int2[])) = ARRAY['account_id', 'idempotency_key']`,
    );
    expect(found.rows).toHaveLength(1);
    const name: string = found.rows[0].name;
    const app = await connect(db.appUrl);
    try {
      const accountId = await ensureAccount(app, randomUUID());
      const key = randomUUID();
      await insertJob(app, { account_id: accountId, idempotency_key: key });
      const driverError = await grab(() => insertJob(app, { account_id: accountId, idempotency_key: key }));
      expect(driverError.code).toBe('23505');
      expect(driverError.constraint).toBe(name);
    } finally {
      await app.end();
    }
    for (let i = 0; i < 3; i++) {
      const modelError = await modelDuplicate();
      expect(modelError.code).toBe('P2002');
      expect(uniqueViolation(modelError)).toBe(name);
      const accountId = await ensureAccount(mig, randomUUID());
      const key = randomUUID();
      await rawInsert(accountId, key);
      const rawError = await grab(() => rawInsert(accountId, key));
      expect(rawError.code).toBe('P2010');
      expect(uniqueViolation(rawError)).toBe(name);
    }
  });

  it('uniqueViolation returns nothing for any other error', async () => {
    const { uniqueViolation } = loadDb();
    const others = [
      await grab(() => client.job.create({ data: data({ state: 'bogus' }) })),
      await grab(() => rawInsert(randomUUID(), randomUUID(), 'bogus')),
      await grab(() => client.document.create({ data: { jobId: randomUUID() } })),
      new Error('x'),
      null,
      undefined,
      'P2002',
      {},
      42,
    ];
    for (const other of others) expect(uniqueViolation(other)).toBeUndefined();
  });

  it('a refused check constraint is recognised with its constraint name', async () => {
    const { checkViolation } = loadDb();
    const app = await connect(db.appUrl);
    let x = '';
    try {
      const driverError = await grab(() => insertJob(app, { state: 'bogus' }));
      expect(driverError.code).toBe('23514');
      x = driverError.constraint;
    } finally {
      await app.end();
    }
    expect(typeof x).toBe('string');
    expect(x.length).toBeGreaterThan(0);
    expect(checkViolation(await grab(() => client.job.create({ data: data({ state: 'bogus' }) })))).toBe(x);
    expect(checkViolation(await grab(() => rawInsert(randomUUID(), randomUUID(), 'bogus')))).toBe(x);
    const foreign = await grab(() => client.document.create({ data: { jobId: randomUUID() } }));
    for (const other of [await modelDuplicate(), foreign, new Error('x'), null, undefined]) {
      expect(checkViolation(other)).toBeUndefined();
    }
  });

  async function skew(mode: 'model' | 'raw'): Promise<any> {
    for (let attempt = 0; attempt < 5; attempt++) {
      const a = await insertJob(mig, { improved_blocks: 0 });
      const b = await insertJob(mig, { improved_blocks: 0 });
      let reads = 0;
      let release: () => void = () => undefined;
      const latch = new Promise<void>((resolve) => {
        release = resolve;
      });
      const bothRead = async () => {
        if (++reads === 2) release();
        await latch;
      };
      const run = (readId: string, writeId: string) =>
        client.$transaction(
          async (tx) => {
            if (mode === 'model') {
              await tx.job.findUniqueOrThrow({ where: { id: readId } });
              await bothRead();
              await tx.job.update({ where: { id: writeId }, data: { improvedBlocks: 1 } });
            } else {
              await tx.$queryRaw`SELECT improved_blocks FROM jobs WHERE id = ${readId}::uuid`;
              await bothRead();
              await tx.$executeRaw`UPDATE jobs SET improved_blocks = 1 WHERE id = ${writeId}::uuid`;
            }
          },
          { ...T, isolationLevel: 'Serializable' },
        );
      const settled = await Promise.allSettled([run(a, b), run(b, a)]);
      const rejected = settled.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (rejected.length === 1) return rejected[0].reason;
      if (rejected.length === 2) throw new Error('both transactions were rejected');
    }
    throw new Error('the database never reported a conflict');
  }

  it('two conflicting serializable transactions are each recognised', async () => {
    const { writeConflict } = loadDb();
    const modelConflict = await skew('model');
    expect(modelConflict.code).toBe('P2034');
    expect(writeConflict(modelConflict)).toBe(true);
    expect(writeConflict(await skew('raw'))).toBe(true);
    const check = await grab(() => client.job.create({ data: data({ state: 'bogus' }) }));
    for (const other of [await modelDuplicate(), check, new Error('x'), null, undefined]) {
      expect(writeConflict(other)).toBe(false);
    }
  }, 60000);
});
