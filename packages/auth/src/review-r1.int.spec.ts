import { randomUUID } from 'node:crypto';
import { migratedDatabase, connect, loadDb, type TestDb } from '../../db/test/helpers/database';
import { ensureAccount, insertJob, insertDocument } from '../../db/test/helpers/rows';

// Review round 1 of DT-043.

describe('review r1: concurrent first-administrator creation makes exactly one administrator', () => {
  // Each start runs create_first_admin in its own transaction that stays open a moment after the call,
  // as a slow start would. The property is the count of administrators after all of them commit; the test
  // does not name how the function serializes.
  const ROUNDS = 5;
  const PARALLEL = 6;

  test(`${ROUNDS} rounds of ${PARALLEL} parallel starts each leave one administrator`, async () => {
    const counts: number[] = [];
    for (let round = 0; round < ROUNDS; round++) {
      const db = await migratedDatabase();
      const admin = await connect(db.adminUrl);
      const apps = await Promise.all(Array.from({ length: PARALLEL }, () => connect(db.appUrl)));
      try {
        await Promise.all(
          apps.map(async (c, i) => {
            await c.query('BEGIN');
            await c.query('SELECT public.create_first_admin($1, $2) AS id', [`${randomUUID()}-${i}@example.test`, 'x']);
            await new Promise((resolve) => setTimeout(resolve, 300));
            await c.query('COMMIT');
          }),
        );
        counts.push((await admin.query("SELECT count(*)::int AS n FROM accounts WHERE role = 'admin'")).rows[0].n as number);
      } finally {
        await Promise.all(apps.map((c) => c.end()));
        await admin.end();
        await db.drop();
      }
    }
    expect(counts).toEqual(Array.from({ length: ROUNDS }, () => 1));
  }, 120000);
});

describe('review r1: no exported query reads a job without an account id', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await migratedDatabase();
  });
  afterAll(async () => {
    await db.drop();
  });

  test("the job status query of the db package does not return another account's job when no account is given", async () => {
    const mig = await connect(db.migratorUrl);
    const { createDbClient, getJobStatus } = await loadDb();
    const client = createDbClient({ url: db.appUrl });
    try {
      const owner = await ensureAccount(mig, randomUUID());
      const jobOfOwner = await insertJob(mig, { account_id: owner });
      await insertDocument(mig, jobOfOwner);
      // A caller holding only a job id (another account guessing or replaying it) must get nothing back:
      // the ticket says a query for a job never runs without an account id.
      let result: unknown;
      try {
        result = await getJobStatus(client, jobOfOwner);
      } catch {
        result = null;
      }
      expect(result).toBeNull();
    } finally {
      await client.$disconnect();
      await mig.end();
    }
  });
});
