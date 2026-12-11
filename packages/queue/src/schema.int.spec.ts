import * as fs from 'node:fs';
import * as path from 'node:path';
import { Client } from 'pg';
import { connect, createTestDatabase } from '../../db/test/helpers/database';
import {
  setupQueueEnv, teardownQueueEnv, seedJob, enqueueUnit, fetchHeld, completeItem, itemRows, queueModule, fixtureHandlers,
} from '../test/queue-helpers';

// Loaded inside the tests so a missing library fails only the tests that use it.
const getConstructionPlans = (schema: string, options: { createSchema: boolean }): string =>
  require('pg-boss').getConstructionPlans(schema, options);

type Database = any;

async function catalog(client: Client) {
  const [columns, indexes, constraints, functions, version] = await Promise.all([
    client.query("SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'pgboss' ORDER BY table_name, ordinal_position"),
    client.query("SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'pgboss' ORDER BY tablename, indexname"),
    client.query("SELECT conrelid::regclass::text AS tbl, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE connamespace = 'pgboss'::regnamespace ORDER BY 1, 2"),
    client.query("SELECT proname, pg_get_functiondef(oid) AS def FROM pg_proc WHERE pronamespace = 'pgboss'::regnamespace ORDER BY proname, oid"),
    client.query('SELECT version FROM pgboss.version'),
  ]);
  return {
    columns: columns.rows,
    indexes: indexes.rows,
    constraints: constraints.rows,
    functions: functions.rows,
    version: version.rows,
  };
}

async function withDatabase<T>(fn: (client: Client, db: Database) => Promise<T>): Promise<T> {
  const db = await createTestDatabase('migrator');
  const client = await connect(db.migratorUrl);
  try {
    return await fn(client, db);
  } finally {
    await client.end();
    await db.drop();
  }
}

function queueMigrationFolder(): string {
  const root = path.resolve(__dirname, '../../db/prisma/migrations');
  const folders = fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.endsWith('_queue'));
  if (folders.length !== 1) throw new Error(`Expected exactly one queue migration folder, found ${folders.length}`);
  return path.join(root, folders[0]!.name);
}

function libraryVersion(): string {
  let dir = path.dirname(require.resolve('pg-boss'));
  while (true) {
    const file = path.join(dir, 'package.json');
    if (fs.existsSync(file)) {
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8')) as { name?: string; version?: string };
      if (pkg.name === 'pg-boss' && pkg.version) return pkg.version;
    }
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error('Could not find the pg-boss package.json');
    dir = parent;
  }
}

describe('queue schema', () => {
  let env: any;

  beforeAll(async () => { env = await setupQueueEnv(); });
  afterAll(async () => { if (env) await teardownQueueEnv(env); });

  it('the migration step installs the queue schema owned by migrator', async () => {
    const present = await env.admin.query("SELECT to_regclass('pgboss.job') IS NOT NULL AS present");
    expect(present.rows[0].present).toBe(true);
    const owner = await env.admin.query("SELECT nspowner::regrole::text AS owner FROM pg_namespace WHERE nspname = 'pgboss'");
    expect(owner.rows[0].owner).toBe('migrator');
    const version = await env.admin.query('SELECT version FROM pgboss.version');
    expect(version.rows).toHaveLength(1);
  });

  it('every DDL statement from app on the queue schema is refused', async () => {
    const before = await catalog(env.admin);
    const statements = [
      'CREATE TABLE pgboss.zz_denied (a int)',
      'ALTER TABLE pgboss.job ADD COLUMN zz_denied int',
      'DROP TABLE pgboss.job',
      'CREATE INDEX zz_denied_idx ON pgboss.job (name)',
      'DROP SCHEMA pgboss CASCADE',
      "CREATE FUNCTION pgboss.zz_denied() RETURNS int LANGUAGE sql AS 'SELECT 1'",
    ];
    for (const sql of statements) {
      const client = await connect(env.db.appUrl);
      try {
        const currentUser = await client.query('SELECT current_user');
        expect(currentUser.rows[0].current_user).toBe('app');
        await expect(client.query(sql)).rejects.toMatchObject({ code: '42501' });
      } finally {
        await client.end();
      }
    }
    expect(await catalog(env.admin)).toEqual(before);
  });

  it('the application role has the privileges the queue needs and no others', async () => {
    const privileges = await env.admin.query(
      "SELECT has_schema_privilege('app', 'pgboss', 'USAGE') AS usage, has_schema_privilege('app', 'pgboss', 'CREATE') AS create, has_table_privilege('app', 'pgboss.job', 'SELECT') AS job_select, has_table_privilege('app', 'pgboss.version', 'SELECT') AS version_select, has_table_privilege('app', 'pgboss.job', 'INSERT') AS insert, has_table_privilege('app', 'pgboss.job', 'UPDATE') AS update, has_table_privilege('app', 'pgboss.job', 'DELETE') AS delete, has_table_privilege('app', 'pgboss.job', 'TRUNCATE') AS truncate, has_table_privilege('app', 'pgboss.job', 'REFERENCES') AS references, has_table_privilege('app', 'pgboss.job', 'TRIGGER') AS trigger",
    );
    expect(privileges.rows[0]).toEqual({
      usage: true, create: false, job_select: true, version_select: true,
      insert: true, update: true, delete: true, truncate: false, references: false, trigger: false,
    });
  });

  it('the application role enqueues, fetches and completes an item on the installed schema without changing it', async () => {
    const before = await catalog(env.admin);
    const seed = await seedJob(env);
    await enqueueUnit(env, seed, 0);
    const held = await fetchHeld(env, 'unit');
    expect(held).not.toBeNull();
    if (held) await completeItem(env, held);
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows.some((row: any) => row.state === 'completed')).toBe(true);
    const q2 = queueModule().createQueue({
      db: env.app, databaseUrl: env.db.appUrl, handlers: fixtureHandlers(['prepare', 'unit', 'finalize']), deadlines: env.deadlines,
    });
    await q2.start({ work: false });
    await q2.stop();
    expect(await catalog(env.admin)).toEqual(before);
  });

  it('the migration equals the construction plan of the installed library version', async () => {
    const planCatalog = await withDatabase(async (client) => {
      await client.query(getConstructionPlans('pgboss', { createSchema: true }));
      return catalog(client);
    });
    const migrationCatalog = await withDatabase(async (client) => {
      const sql = fs.readFileSync(path.join(queueMigrationFolder(), 'migration.sql'), 'utf8');
      await client.query(sql);
      return catalog(client);
    });
    const version = libraryVersion();
    expect({ version, catalog: migrationCatalog }).toEqual({ version, catalog: planCatalog });
  });

  it('the comparison can fail: a plan with one more column differs', async () => {
    const plain = await withDatabase(async (client) => {
      await client.query(getConstructionPlans('pgboss', { createSchema: true }));
      return catalog(client);
    });
    const altered = await withDatabase(async (client) => {
      await client.query(getConstructionPlans('pgboss', { createSchema: true }));
      await client.query('ALTER TABLE pgboss.job ADD COLUMN zz_extra int');
      return catalog(client);
    });
    expect(altered).not.toEqual(plain);
  });

  it('there is exactly one queue migration folder and it is plain SQL', () => {
    const root = path.resolve(__dirname, '../../db/prisma/migrations');
    const folders = fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.endsWith('_queue'));
    expect(folders).toHaveLength(1);
    const folder = path.join(root, folders[0]!.name);
    expect(fs.existsSync(path.join(folder, 'migration.sql'))).toBe(true);
    const files = fs.readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile());
    expect(files.filter((file) => /\.(ts|js)$/.test(file.name))).toEqual([]);
  });
});
