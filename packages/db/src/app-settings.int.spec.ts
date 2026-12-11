// A role-level setting of the application role (ALTER ROLE ... SET) must not redirect the application's
// connection or the database functions: the client sets every setting it relies on at connect, and the
// functions carry a fixed search path.
import { connect, loadDb, migratedDatabase, withClient } from '../test/helpers/database';
import { accountOf, insertJob } from '../test/helpers/rows';

describe('role-level settings of the application role', () => {
  let db: Awaited<ReturnType<typeof migratedDatabase>>;

  beforeAll(async () => {
    db = await migratedDatabase();
    // Scoped to this database, so the shared role of the cluster is untouched once the database is dropped.
    await withClient(db.adminUrl, async (c) => {
      await c.query(`ALTER ROLE app IN DATABASE "${db.name}" SET search_path = pg_catalog`);
      await c.query(`ALTER ROLE app IN DATABASE "${db.name}" SET TimeZone = 'Asia/Tokyo'`);
    });
  }, 120000);

  afterAll(async () => {
    await db?.drop();
  });

  test('the client connection keeps its own search path and time zone', async () => {
    const { createDbClient, getJobStatus } = loadDb();
    const mig = await connect(db.migratorUrl);
    const client = createDbClient({ url: db.appUrl });
    try {
      const rows = await client.$queryRaw`SELECT current_setting('search_path') AS path, current_setting('TimeZone') AS zone`;
      expect(rows).toEqual([{ path: 'public', zone: 'UTC' }]);
      const id = await insertJob(mig, {});
      expect(await getJobStatus(client, await accountOf(mig, id), id)).not.toBeNull();
    } finally {
      await client.$disconnect();
      await mig.end();
    }
  });

  test('the database functions work for a connection that took the role-level path', async () => {
    const mig = await connect(db.migratorUrl);
    const app = await connect(db.appUrl);
    try {
      const shown = await app.query("SELECT current_setting('search_path') AS path");
      expect(shown.rows[0].path).toBe('pg_catalog');
      const id = await insertJob(mig, {});
      await app.query("SELECT public.transition_job($1, 'checking')", [id]);
      const events = await mig.query('SELECT state FROM job_events WHERE job_id = $1', [id]);
      expect(events.rows).toEqual([{ state: 'checking' }]);
    } finally {
      await app.end();
      await mig.end();
    }
  });
});
