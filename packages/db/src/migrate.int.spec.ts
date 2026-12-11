import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Client } from 'pg';
import { connect, createTestDatabase, runMigrationStep } from '../test/helpers/database';
import { insertJob, tableNames } from '../test/helpers/rows';

jest.setTimeout(120_000);

const SEED_ENV = (root: string) => ({ DT_SEED_ROOT: root });
const PROOF =
  'CREATE TABLE IF NOT EXISTS seed_proof (id serial PRIMARY KEY, name text UNIQUE NOT NULL, jobs_seen int NOT NULL, who text NOT NULL)';
const roots: string[] = [];
type Db = Awaited<ReturnType<typeof createTestDatabase>>;
type StepResult = Awaited<ReturnType<typeof runMigrationStep>>;

afterAll(() => {
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

function makeSeedRoot(loaders: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt020-seed-'));
  roots.push(root);
  for (const [name, source] of Object.entries(loaders)) {
    const dir = path.join(root, name, 'seed');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'load.mjs'), source);
  }
  return root;
}

function loader(name: string, extra = ''): string {
  return `export default async function load(client) {
  await client.query(${JSON.stringify(PROOF)});
  const r = await client.query('SELECT count(*)::int AS n FROM jobs');
  await client.query("INSERT INTO seed_proof (name, jobs_seen, who) VALUES ($1, $2, current_user) ON CONFLICT (name) DO NOTHING", [${JSON.stringify(name)}, r.rows[0].n]);
  ${extra}
}
`;
}

async function withDb(fn: (db: Db) => Promise<void>): Promise<void> {
  const db = await createTestDatabase('migrator');
  try {
    await fn(db);
  } finally {
    await db.drop();
  }
}

async function snapshot(client: Client) {
  const q = async (sql: string) => (await client.query(sql)).rows;
  return {
    columns: await q(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, column_name`),
    constraints: await q(`SELECT conrelid::regclass::text AS rel, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2, 3`),
    functions: await q(`SELECT proname, md5(pg_get_functiondef(oid)) AS def_md5 FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND prokind IN ('f', 'p') ORDER BY 1, 2`),
    migrations: await q('SELECT migration_name, checksum, finished_at, applied_steps_count FROM _prisma_migrations ORDER BY migration_name'),
  };
}

async function queryOnce(url: string, sql: string) {
  const c = await connect(url);
  try {
    return (await c.query(sql)).rows;
  } finally {
    await c.end();
  }
}

async function proofNames(url: string): Promise<string[]> {
  const t = await queryOnce(url, "SELECT to_regclass('public.seed_proof') AS t");
  if (t[0].t === null) return [];
  return (await queryOnce(url, 'SELECT name FROM seed_proof ORDER BY id')).map((r) => r.name as string);
}

const step = (db: Db, root: string): Promise<StepResult> =>
  runMigrationStep({ url: db.migratorUrl, env: SEED_ENV(root) });

function expectOk(r: StepResult): void {
  expect(r.code).toBe(0);
  expect(r.signal).toBeNull();
}

function expectFailed(r: StepResult): void {
  expect(typeof r.code).toBe('number');
  expect(r.code).not.toBe(0);
  expect(r.signal).toBeNull();
}

describe('migration step', () => {
  it('migrations apply on an empty database and a second run is a no-op', () =>
    withDb(async (db) => {
      const root = makeSeedRoot({});
      expectOk(await step(db, root));
      const client = await connect(db.migratorUrl);
      try {
        expect(await tableNames(client)).toEqual(
          expect.arrayContaining(['jobs', 'documents', 'blocks', 'units', 'job_events']),
        );
        const id = await insertJob(client, {});
        const jobsBefore = (await client.query('SELECT * FROM jobs')).rows;
        const before = await snapshot(client);
        expectOk(await step(db, root));
        expect(await snapshot(client)).toEqual(before);
        const jobsAfter = (await client.query('SELECT * FROM jobs')).rows;
        expect(jobsAfter).toEqual(jobsBefore);
        expect(jobsAfter).toHaveLength(1);
        expect(jobsAfter[0].id).toBe(id);
      } finally {
        await client.end();
      }
    }));

  it('a fixture loader runs after them and is a no-op on the second run', () =>
    withDb(async (db) => {
      const root = makeSeedRoot({ alpha: loader('alpha'), beta: loader('beta') });
      const sql = 'SELECT name, jobs_seen, who, id FROM seed_proof ORDER BY id';
      expectOk(await step(db, root));
      const first = await queryOnce(db.migratorUrl, sql);
      expect(first.map((r) => r.name)).toEqual(['alpha', 'beta']);
      expect(first.map((r) => r.who)).toEqual(['migrator', 'migrator']);
      expectOk(await step(db, root));
      expect(await queryOnce(db.migratorUrl, sql)).toEqual(first);
    }));

  it('a loader runs in one transaction as migrator', () =>
    withDb(async (db) => {
      const extra = `await client.query("INSERT INTO seed_proof (name, jobs_seen, who) VALUES ('one-extra', 0, current_user)"); throw new Error('boom');`;
      const root = makeSeedRoot({ one: loader('one', extra) });
      const res = await step(db, root);
      expectFailed(res);
      // The failure must come from the loader, after the migrations: the schema is there and the loader is named.
      expect(res.stderr).toContain('one');
      const client = await connect(db.migratorUrl);
      try {
        expect(await tableNames(client)).toContain('jobs');
      } finally {
        await client.end();
      }
      const names = await proofNames(db.migratorUrl);
      expect(names).not.toContain('one');
      expect(names).not.toContain('one-extra');
    }));

  it('a failing fixture loader fails the step by name', () =>
    withDb(async (db) => {
      const root = makeSeedRoot({
        'a-ok': loader('a-ok'),
        'b-bad': loader('b-bad', "throw new Error('bad');"),
        'c-after': loader('c-after'),
      });
      const res = await step(db, root);
      expectFailed(res);
      expect(res.stderr).toContain('b-bad');
      const names = await proofNames(db.migratorUrl);
      expect(names).toContain('a-ok');
      expect(names).not.toContain('b-bad');
      expect(names).not.toContain('c-after');
    }));

  it('the loaders never run before the migrations', async () => {
    await withDb(async (db) => {
      expectOk(await step(db, makeSeedRoot({ alpha: loader('alpha') })));
      const rows = await queryOnce(db.migratorUrl, "SELECT jobs_seen FROM seed_proof WHERE name = 'alpha'");
      expect(rows).toHaveLength(1);
      expect(typeof rows[0].jobs_seen).toBe('number');
    });
    await withDb(async (db) => {
      const bad = new URL(db.migratorUrl);
      bad.password = 'wrong';
      const env = SEED_ENV(makeSeedRoot({ alpha: loader('alpha') }));
      expectFailed(await runMigrationStep({ url: bad.toString(), env }));
      const t = await queryOnce(db.adminUrl, "SELECT to_regclass('public.seed_proof') AS t");
      expect(t[0].t).toBeNull();
    });
  });
});
