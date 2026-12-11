import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { connect, createTestDatabase, runMigrationStep } from '../test/helpers/database';
import { repoRoot } from '../test/helpers/env';
import { insertJob, tableNames } from '../test/helpers/rows';

type Db = Awaited<ReturnType<typeof createTestDatabase>>;
type Res = Awaited<ReturnType<typeof runMigrationStep>>;

const tmpDirs: string[] = [];
const ITEMS_SQL = "CREATE TABLE items (id int PRIMARY KEY, label text); INSERT INTO items VALUES (1,'one'),(2,'two');";

function workspace() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dt020-fold-'));
  tmpDirs.push(tmp);
  const migrations = path.join(tmp, 'migrations');
  const schema = path.join(tmp, 'schema');
  const seed = path.join(tmp, 'seed');
  fs.cpSync(path.join(repoRoot, 'packages/db/prisma/migrations'), migrations, { recursive: true });
  fs.cpSync(path.join(repoRoot, 'packages/db/prisma/schema'), schema, { recursive: true });
  fs.mkdirSync(seed);
  return {
    env: { DT_MIGRATIONS_DIR: migrations, DT_SCHEMA_DIR: schema, DT_SEED_ROOT: seed },
    addFolder(name: string, sql: string, domain?: string) {
      fs.mkdirSync(path.join(migrations, name), { recursive: true });
      fs.writeFileSync(path.join(migrations, name, 'migration.sql'), sql);
      if (domain) {
        const file = path.join(schema, `${domain}.prisma`);
        if (!fs.existsSync(file)) {
          const cap = domain.charAt(0).toUpperCase() + domain.slice(1);
          fs.writeFileSync(file, `model Fixture${cap} {\n  id Int @id\n  @@map("fixture_${domain}")\n}\n`);
        }
      }
    },
    removeFolder(name: string) {
      fs.rmSync(path.join(migrations, name), { recursive: true, force: true });
    },
  };
}
type Ws = ReturnType<typeof workspace>;

const step = (db: Db, ws: Ws) => runMigrationStep({ url: db.migratorUrl, env: ws.env });

function applied(r: Res) {
  expect(r.code).toBe(0);
  expect(r.signal).toBeNull();
}

function refused(r: Res, folder: string) {
  expect(typeof r.code).toBe('number');
  expect(r.code).not.toBe(0);
  expect(r.signal).toBeNull();
  expect((r.stderr + r.stdout).includes(folder)).toBe(true);
}

async function withDb(fn: (db: Db) => Promise<void>) {
  const db = await createTestDatabase('migrator');
  try {
    await fn(db);
  } finally {
    await db.drop();
  }
}

async function query<T>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const client = await connect(db.migratorUrl);
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

async function tables(db: Db): Promise<string[]> {
  const client = await connect(db.migratorUrl);
  try {
    return await tableNames(client);
  } finally {
    await client.end();
  }
}

const migrationNames = async (db: Db) =>
  (await query<{ migration_name: string }>(db, 'SELECT migration_name FROM _prisma_migrations ORDER BY finished_at, migration_name')).map((r) => r.migration_name);

const itemValues = async (db: Db, column: string) =>
  (await query<{ v: string }>(db, `SELECT ${column} AS v FROM items ORDER BY id`)).map((r) => r.v);

async function hasLabel(db: Db) {
  const rows = await query(db, "SELECT 1 FROM information_schema.columns WHERE table_name = 'items' AND column_name = 'label'");
  return rows.length === 1;
}

async function itemsSetup(db: Db, ws: Ws) {
  applied(await step(db, ws));
  ws.addFolder('29990201000000_items_second', ITEMS_SQL, 'second');
  applied(await step(db, ws));
}

afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('migration folders', () => {
  test('a fixture folder for a second domain is applied after the core folder it references', async () => {
    await withDb(async (db) => {
      const ws = workspace();
      applied(await step(db, ws));
      ws.addFolder('29990101000000_widgets_second', 'CREATE TABLE widgets (id uuid PRIMARY KEY, job_id uuid NOT NULL REFERENCES jobs(id));', 'second');
      applied(await step(db, ws));
      expect(await tables(db)).toContain('widgets');
      const client = await connect(db.migratorUrl);
      try {
        await insertJob(client);
        const [job] = (await client.query('SELECT id FROM jobs LIMIT 1')).rows;
        await client.query('INSERT INTO widgets (id, job_id) VALUES (gen_random_uuid(), $1)', [job.id]);
      } finally {
        await client.end();
      }
      expect(await query(db, 'SELECT id FROM widgets')).toHaveLength(1);
      const names = await migrationNames(db);
      expect(names[names.length - 1]).toBe('29990101000000_widgets_second');
      expect(names).toEqual([...names].sort());
      applied(await step(db, ws));
      expect(await migrationNames(db)).toEqual(names);
    });
  }, 120000);

  test('a fixture folder dated before an applied one is refused by name', async () => {
    await withDb(async (db) => {
      const ws = workspace();
      const sql = 'CREATE TABLE late_items (id int PRIMARY KEY);';
      applied(await step(db, ws));
      ws.addFolder('19990101000000_late_second', sql, 'second');
      refused(await step(db, ws), '19990101000000_late_second');
      expect(await tables(db)).not.toContain('late_items');
      ws.removeFolder('19990101000000_late_second');
      ws.addFolder('29990102000000_late_second', sql, 'second');
      applied(await step(db, ws));
      expect(await tables(db)).toContain('late_items');
    });
  }, 120000);

  test('a folder whose name ends with a domain that has no schema file is refused by name', async () => {
    await withDb(async (db) => {
      const ws = workspace();
      ws.addFolder('29990103000000_orphan_nodomain', 'CREATE TABLE orphan_items (id int PRIMARY KEY);');
      refused(await step(db, ws), '29990103000000_orphan_nodomain');
      expect(await tables(db)).not.toContain('orphan_items');
      ws.removeFolder('29990103000000_orphan_nodomain');
      ws.addFolder('29990104000000_orphan2_nodomain2', 'CREATE TABLE orphan2_items (id int PRIMARY KEY);', 'nodomain2');
      applied(await step(db, ws));
      expect(await tables(db)).toContain('orphan2_items');
    });
  }, 120000);

  test('a bare DROP COLUMN is refused', async () => {
    await withDb(async (db) => {
      const ws = workspace();
      await itemsSetup(db, ws);
      ws.addFolder('29990202000000_drop_label_second', 'ALTER TABLE items DROP COLUMN label;', 'second');
      refused(await step(db, ws), '29990202000000_drop_label_second');
      expect(await hasLabel(db)).toBe(true);
      expect(await itemValues(db, 'label')).toEqual(['one', 'two']);
    });
  }, 120000);

  test('a drop that copies the column first is applied with the values kept', async () => {
    await withDb(async (db) => {
      const ws = workspace();
      await itemsSetup(db, ws);
      ws.addFolder('29990203000000_copy_label_second', 'ALTER TABLE items ADD COLUMN name text; UPDATE items SET name = label; ALTER TABLE items DROP COLUMN label;', 'second');
      applied(await step(db, ws));
      expect(await itemValues(db, 'name')).toEqual(['one', 'two']);
      expect(await hasLabel(db)).toBe(false);
    });
    await withDb(async (db) => {
      const ws = workspace();
      await itemsSetup(db, ws);
      ws.addFolder('29990203000000_copy_label_second', 'CREATE TABLE items_archive (id int, label text); INSERT INTO items_archive SELECT id, label FROM items; ALTER TABLE items DROP COLUMN label;', 'second');
      applied(await step(db, ws));
      const archive = await query<{ label: string }>(db, 'SELECT label FROM items_archive ORDER BY id');
      expect(archive.map((r) => r.label)).toEqual(['one', 'two']);
      expect(await hasLabel(db)).toBe(false);
    });
  }, 120000);

  test('a rename keeps the values', async () => {
    await withDb(async (db) => {
      const ws = workspace();
      await itemsSetup(db, ws);
      ws.addFolder('29990204000000_rename_label_second', 'ALTER TABLE items RENAME COLUMN label TO name;', 'second');
      applied(await step(db, ws));
      expect(await itemValues(db, 'name')).toEqual(['one', 'two']);
    });
  }, 120000);
});
