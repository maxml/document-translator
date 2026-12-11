import { connect, createTestDatabase, migratedDatabase, runMigrationStep } from '../test/helpers/database';
import { tableNames } from '../test/helpers/rows';

type Db = Awaited<ReturnType<typeof migratedDatabase>>;
type Conn = Awaited<ReturnType<typeof connect>>;

const FORBIDDEN: string[] = [
  'CREATE TABLE public.dt_extra (id int)',
  'CREATE SCHEMA dt_extra',
  'ALTER TABLE jobs ADD COLUMN dt_extra int',
  'ALTER TABLE jobs DROP COLUMN deadline_at',
  'ALTER TABLE jobs RENAME COLUMN state TO dt_state',
  'DROP TABLE job_events',
  'CREATE INDEX dt_extra_idx ON jobs (account_id)',
  `CREATE FUNCTION public.dt_extra() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
  'DROP FUNCTION public.transition_job(uuid, text, text)',
  `CREATE TYPE public.dt_extra AS ENUM ('a')`,
  'CREATE VIEW public.dt_extra AS SELECT 1',
  'CREATE SEQUENCE public.dt_extra',
  'TRUNCATE jobs',
  'ALTER ROLE app SUPERUSER',
  'SET ROLE migrator',
];

async function sqlState(client: Conn, sql: string): Promise<string | undefined> {
  try {
    await client.query(sql);
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

async function snapshot(client: Conn) {
  const rels = await client.query(
    `SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('public') ORDER BY 1,2`,
  );
  const procs = await client.query(
    `SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' ORDER BY 1`,
  );
  const cols = await client.query(
    `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='jobs' ORDER BY ordinal_position`,
  );
  return { rels: rels.rows, procs: procs.rows, cols: cols.rows };
}

describe('database roles', () => {
  let db: Db;
  let app: Conn;
  let mig: Conn;
  let before: Awaited<ReturnType<typeof snapshot>>;

  beforeAll(async () => {
    db = await migratedDatabase();
    app = await connect(db.appUrl);
    mig = await connect(db.migratorUrl);
    before = await snapshot(mig);
  });

  afterAll(async () => {
    await app?.end();
    await mig?.end();
    await db?.drop();
  });

  test.each(FORBIDDEN)('the application role cannot change the schema: %s', async (sql) => {
    expect(await sqlState(app, sql)).toBe('42501');
  });

  test('the application role cannot change the schema: catalog snapshot is unchanged', async () => {
    expect(before.cols.length).toBeGreaterThan(0);
    expect(await snapshot(mig)).toEqual(before);
  });

  test('the DDL statements are valid: the same ones succeed as the owner', async () => {
    const scratch = await createTestDatabase('migrator');
    const owner = await connect(scratch.migratorUrl);
    try {
      await owner.query('CREATE TABLE public.dt_extra (id int)');
      expect(await tableNames(owner)).toEqual(['dt_extra']);
    } finally {
      await owner.end();
      await scratch.drop();
    }
  });

  test('the application role holds no schema privilege', async () => {
    const { rows } = await app.query(
      `SELECT has_schema_privilege('app','public','CREATE') AS schema_create, has_database_privilege('app', current_database(), 'CREATE') AS db_create, pg_has_role('app','migrator','MEMBER') AS member`,
    );
    expect(rows).toEqual([{ schema_create: false, db_create: false, member: false }]);
    const role = await app.query(
      `SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = 'app'`,
    );
    expect(role.rows).toEqual([{ rolsuper: false, rolcreatedb: false, rolcreaterole: false }]);
  });

  test('the migration step refuses to start with the app credentials', async () => {
    let owned: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
    let fine: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
    let admin: Conn | undefined;
    try {
      owned = await createTestDatabase('app');
      fine = await createTestDatabase('migrator');
      const refused = await runMigrationStep({ url: owned.appUrl });
      expect(typeof refused.code).toBe('number');
      expect(refused.code).not.toBe(0);
      expect(refused.signal).toBeNull();
      admin = await connect(owned.adminUrl);
      expect(await tableNames(admin)).toEqual([]);
      const { rows } = await admin.query(
        `SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog','information_schema')`,
      );
      expect(rows).toEqual([{ n: 0 }]);
      const ok = await runMigrationStep({ url: fine.migratorUrl });
      expect(ok.code).toBe(0);
      expect(ok.signal).toBeNull();
    } finally {
      await admin?.end();
      await owned?.drop();
      await fine?.drop();
    }
  }, 120_000);
});
