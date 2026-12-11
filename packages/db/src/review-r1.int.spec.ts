// Review round 1 of the core data model: each test states a property the change claims and
// checks it where a bad value would be stored (the database, the migration step, the status reader).
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { connect, createTestDatabase, loadDb, migratedDatabase, runMigrationStep, withClient } from '../test/helpers/database';
import { repoRoot } from '../test/helpers/env';
import { accountOf, ensureAccount, eventRows, insertJob, jobRow, tableNames } from '../test/helpers/rows';

type Db = Awaited<ReturnType<typeof migratedDatabase>>;
type Conn = Awaited<ReturnType<typeof connect>>;

const MINUTE = 60 * 1000;
const tmpDirs: string[] = [];

async function outcome(p: Promise<unknown>): Promise<'ok' | string> {
  try {
    await p;
    return 'ok';
  } catch (error) {
    return String((error as { code?: string }).code ?? 'error');
  }
}

afterAll(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

describe('review r1: the app role cannot bypass the job rules', () => {
  let db: Db;
  let mig: Conn;
  let app: Conn;

  beforeAll(async () => {
    db = await migratedDatabase();
    mig = await connect(db.migratorUrl);
    app = await connect(db.appUrl);
  }, 120000);

  afterAll(async () => {
    await app?.end();
    await mig?.end();
    await db?.drop();
  });

  // Ticket: "a job that succeeds, fails or is cancelled on any path ... has a terminal event without its handler writing one".
  test.each(['succeeded', 'failed', 'cancelled'])(
    'a job that app stores in the terminal state %s has a terminal event, or the row is refused',
    async (state) => {
      const key = crypto.randomBytes(8).toString('hex');
      const account = await ensureAccount(app, crypto.randomUUID());
      const res = await outcome(insertJob(app, { state, idempotency_key: key, account_id: account, error_code: state === 'failed' ? 'x' : null }));
      const rows = (await mig.query('SELECT id FROM jobs WHERE account_id = $1 AND idempotency_key = $2', [account, key])).rows;
      if (res !== 'ok') {
        expect(rows).toHaveLength(0);
        return;
      }
      const events = await eventRows(mig, rows[0].id);
      expect(events.map((e) => e.state)).toContain(state);
    },
  );

  // Ticket: narrowJobDeadline exists "so no caller can give a job more time than it was accepted with".
  test('a plain update by app cannot move a job deadline later', async () => {
    const accepted = new Date(Date.now() + 30 * MINUTE);
    const id = await insertJob(app, { deadline_at: accepted });
    const later = new Date(accepted.getTime() + 24 * 60 * MINUTE);
    await outcome(app.query('UPDATE jobs SET deadline_at = $2 WHERE id = $1', [id, later]));
    const stored = (await jobRow(mig, id)).deadline_at as Date;
    expect(stored.getTime()).toBeLessThanOrEqual(accepted.getTime());
  });

  // Ticket (A2): a job row that describes an impossible job is refused; transition_job refuses an error code outside failed.
  test('a failed job carries a non-empty error code and a job that is not failed carries none', async () => {
    const live = await insertJob(app, {});
    await outcome(app.query("UPDATE jobs SET error_code = 'bogus' WHERE id = $1", [live]));
    expect((await jobRow(mig, live)).error_code).toBeNull();

    const failing = await insertJob(app, {});
    await outcome(app.query("SELECT transition_job($1, 'failed', '')", [failing]));
    const row = await jobRow(mig, failing);
    if (row.state === 'failed') expect(row.error_code).not.toBe('');
  });

  // Ticket (A3): terminal states accept no transition; the last event of a finished job is its terminal event.
  test('a finished job takes no further events, and app cannot forge a state change event', async () => {
    const id = await insertJob(app, {});
    for (const to of ['checking', 'queued', 'running', 'succeeded']) {
      await app.query('SELECT transition_job($1, $2)', [id, to]);
    }
    await outcome(app.query("SELECT append_job_event($1, 'progress')", [id]));
    const after = await eventRows(mig, id);
    expect(after[after.length - 1].state).toBe('succeeded');

    const live = await insertJob(app, {});
    await outcome(app.query("SELECT append_job_event($1, 'state_changed', '{\"from\":\"running\"}'::jsonb)", [live]));
    const forged = (await eventRows(mig, live)).filter((e) => e.kind === 'state_changed' && e.state === null);
    expect(forged).toHaveLength(0);
  });

  // Ticket goal: "A client can ask for the state of a job after any restart and get the same answer."
  test('the status query returns the state of the job, also when the last event is not a state change', async () => {
    const id = await insertJob(app, {});
    await app.query("SELECT transition_job($1, 'checking')", [id]);
    await app.query("SELECT append_job_event($1, 'progress')", [id]);
    const { createDbClient, getJobStatus } = loadDb();
    const client = createDbClient({ url: db.appUrl });
    try {
      const status = await getJobStatus(client, await accountOf(mig, id), id);
      expect(status).not.toBeNull();
      const top = Object.entries(status as Record<string, unknown>).filter(([k]) => k !== 'units' && k !== 'lastEvent');
      expect(top.map(([, v]) => v)).toContain('checking');
    } finally {
      await client.$disconnect();
    }
  });
});

// Ticket (A4): "writeConflict(error) shall recognise a serialization failure in each form the driver gives it".
// The frozen conflict case only reaches writeConflict through the client wrapper that rethrows P2034, so the
// driver form is never read there; this case gives writeConflict the driver's own error.
describe('review r1: a serialization failure in the driver form', () => {
  test('writeConflict recognises the error the driver raises at commit', async () => {
    const db = await migratedDatabase();
    const mig = await connect(db.migratorUrl);
    const a = await connect(db.appUrl);
    const b = await connect(db.appUrl);
    try {
      const { writeConflict } = loadDb();
      const x = await insertJob(mig, {});
      const y = await insertJob(mig, {});
      let caught: unknown;
      for (const c of [a, b]) await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
      await a.query('SELECT improved_blocks FROM jobs WHERE id = $1', [x]);
      await b.query('SELECT improved_blocks FROM jobs WHERE id = $1', [y]);
      await a.query('UPDATE jobs SET improved_blocks = 1 WHERE id = $1', [y]);
      await b.query('UPDATE jobs SET improved_blocks = 1 WHERE id = $1', [x]);
      await a.query('COMMIT');
      try {
        await b.query('COMMIT');
      } catch (error) {
        caught = error;
      }
      expect((caught as { code?: string } | undefined)?.code).toBe('40001');
      expect(writeConflict(caught)).toBe(true);
    } finally {
      await a.end();
      await b.end();
      await mig.end();
      await db.drop();
    }
  }, 120000);
});

describe('review r1: the migration step', () => {
  // compose/migrate.yml builds DATABASE_URL from MIGRATOR_DB_USER, and .env.example gives APP_DB_USER: the step
  // must refuse app credentials in that configuration too, not only when MIGRATOR_DB_USER is left unset.
  test('the step refuses app credentials given the way compose gives credentials', async () => {
    const owned = await createTestDatabase('app');
    try {
      const appUser = decodeURIComponent(new URL(owned.appUrl).username);
      const r = await runMigrationStep({ url: owned.appUrl, env: { MIGRATOR_DB_USER: appUser, APP_DB_USER: appUser } });
      expect(r.code).not.toBe(0);
      const tables = await withClient(owned.adminUrl, (c) => tableNames(c));
      expect(tables).toEqual([]);
    } finally {
      await owned.drop();
    }
  }, 120000);

  // DT-001 creates the application role from APP_DB_USER, which .env may override; the grants must reach that role.
  test('the grants reach the application role named by APP_DB_USER', async () => {
    const name = `dt_app_${crypto.randomBytes(4).toString('hex')}`;
    const adminMaint = (() => {
      const u = new URL(process.env.DT_TEST_ADMIN_URL as string);
      u.pathname = '/postgres';
      return u.toString();
    })();
    await withClient(adminMaint, (c) => c.query(`CREATE ROLE "${name}" LOGIN PASSWORD 'x'`));
    const db = await createTestDatabase('migrator');
    try {
      const r = await runMigrationStep({ url: db.migratorUrl, env: { APP_DB_USER: name } });
      expect(r.code).toBe(0);
      const rows = await withClient(db.adminUrl, (c) =>
        c.query(`SELECT has_table_privilege($1, 'public.jobs', 'SELECT') AS can_read,
                        has_column_privilege($1, 'public.jobs', 'state', 'UPDATE') AS can_set_state`, [name]),
      );
      expect(rows.rows[0]).toEqual({ can_read: true, can_set_state: false });
    } finally {
      await db.drop();
      await withClient(adminMaint, (c) => c.query(`DROP ROLE IF EXISTS "${name}"`));
    }
  }, 120000);

  function workspace() {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dt020-rev-'));
    tmpDirs.push(tmp);
    const migrations = path.join(tmp, 'migrations');
    const schema = path.join(tmp, 'schema');
    const seed = path.join(tmp, 'seed');
    fs.cpSync(path.join(repoRoot, 'packages/db/prisma/migrations'), migrations, { recursive: true });
    fs.cpSync(path.join(repoRoot, 'packages/db/prisma/schema'), schema, { recursive: true });
    fs.mkdirSync(seed);
    fs.writeFileSync(path.join(schema, 'second.prisma'), 'model FixtureSecond {\n  id Int @id\n  @@map("fixture_second")\n}\n');
    return {
      env: { DT_MIGRATIONS_DIR: migrations, DT_SCHEMA_DIR: schema, DT_SEED_ROOT: seed },
      addFolder(name: string, sql: string) {
        fs.mkdirSync(path.join(migrations, name), { recursive: true });
        fs.writeFileSync(path.join(migrations, name, 'migration.sql'), sql);
      },
    };
  }

  // Ticket (A8): "a migration.sql drops a column that no earlier statement of the same file reads into another column or table".
  test.each([
    ['a DROP without the COLUMN keyword', 'ALTER TABLE items DROP label;'],
    ['the second column of one ALTER TABLE', "ALTER TABLE items ADD COLUMN extra text; UPDATE items SET extra = 'e'; ALTER TABLE items DROP COLUMN extra, DROP COLUMN label;"],
    ['an UPDATE that only blanks the column', 'UPDATE items SET label = NULL; ALTER TABLE items DROP COLUMN label;'],
  ])('a column dropped without being copied is refused: %s', async (_title, sql) => {
    const db = await createTestDatabase('migrator');
    try {
      const ws = workspace();
      expect((await runMigrationStep({ url: db.migratorUrl, env: ws.env })).code).toBe(0);
      ws.addFolder('29990301000000_items_second', "CREATE TABLE items (id int PRIMARY KEY, label text); INSERT INTO items VALUES (1,'one'),(2,'two');");
      expect((await runMigrationStep({ url: db.migratorUrl, env: ws.env })).code).toBe(0);
      ws.addFolder('29990302000000_drop_second', sql);
      const r = await runMigrationStep({ url: db.migratorUrl, env: ws.env });
      expect(r.code).not.toBe(0);
      expect(r.stderr + r.stdout).toContain('29990302000000_drop_second');
      const labels = await withClient(db.migratorUrl, (c) => c.query('SELECT label FROM items ORDER BY id'));
      expect(labels.rows.map((x) => x.label)).toEqual(['one', 'two']);
    } finally {
      await db.drop();
    }
  }, 120000);
});
