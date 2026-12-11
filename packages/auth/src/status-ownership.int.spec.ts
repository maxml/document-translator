import { randomUUID } from 'node:crypto';
import { migratedDatabase, connect, loadDb, type TestDb } from '../../db/test/helpers/database';
import { ensureAccount, insertJob } from '../../db/test/helpers/rows';

describe('the job status query scopes the job by the account id', () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await migratedDatabase();
  });
  afterAll(async () => {
    await db.drop();
  });

  test('the owner reads her job, another account and a malformed id read it as not found', async () => {
    const mig = await connect(db.migratorUrl);
    const { createDbClient, getJobStatus } = await loadDb();
    const client = createDbClient({ url: db.appUrl });
    try {
      const owner = await ensureAccount(mig, randomUUID());
      const other = await ensureAccount(mig, randomUUID());
      const job = await insertJob(mig, { account_id: owner });
      const own = await getJobStatus(client, owner, job);
      expect(own).not.toBeNull();
      expect(own?.state).toBe('received');
      expect(await getJobStatus(client, other, job)).toBeNull();
      expect(await getJobStatus(client, randomUUID(), job)).toBeNull();
      expect(await getJobStatus(client, 'not-a-uuid', job)).toBeNull();
      expect(await getJobStatus(client, owner, 'not-a-uuid')).toBeNull();
      expect(await getJobStatus(client, owner, randomUUID())).toBeNull();
    } finally {
      await client.$disconnect();
      await mig.end();
    }
  });
});
