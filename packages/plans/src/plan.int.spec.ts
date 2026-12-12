import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { startPlansFixture, type PlansFixture } from '../testing';
import { startAuthFixture, type AuthFixture } from '../../auth/src/test-helpers';
import { connect, runMigrationStep, migratedDatabase } from '../../db/test/helpers/database';
import { tableNames } from '../../db/test/helpers/rows';

async function sqlState(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
    return 'resolved';
  } catch (error) {
    return (error as { code?: string }).code ?? 'rejected without code';
  }
}

const COLUMNS = ['max_pdf_bytes', 'max_text_bytes', 'max_pdf_pages', 'max_translations_at_once'];
const INSERT_ACCOUNT =
  "INSERT INTO accounts (id, email, password_hash, created_at) VALUES (gen_random_uuid(), $1, 'x', now()) RETURNING id";

describe('the free plan exists with its four limits and a new account is on it', () => {
  let f: PlansFixture;
  let a: AuthFixture;

  beforeAll(async () => {
    f = await startPlansFixture();
    a = await startAuthFixture();
  }, 180000);
  afterAll(async () => {
    await f?.stop();
  });
  afterAll(async () => {
    await a?.stop();
  });

  test('the migration seeds exactly the free plan', async () => {
    const { rows } = await f.admin.query('SELECT * FROM plans');
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.name).toBe('free');
    expect(Number(row.max_pdf_bytes)).toBe(26214400);
    expect(Number(row.max_text_bytes)).toBe(170000);
    expect(Number(row.max_pdf_pages)).toBe(400);
    expect(Number(row.max_translations_at_once)).toBe(2);
  });

  test('plans and job_limits are listed among the tables', async () => {
    const names = await tableNames(f.admin);
    expect(names).toEqual(expect.arrayContaining(['plans', 'job_limits']));
  });

  test.each(COLUMNS)('a plan with a negative %s is refused by a check', async (column) => {
    const values = COLUMNS.map((c) => (c === column ? -1 : 1));
    const state = await sqlState(
      f.admin.query(`INSERT INTO plans (name, ${COLUMNS.join(', ')}) VALUES ($1, $2, $3, $4, $5)`, [
        `plan-${randomUUID()}`,
        ...values,
      ]),
    );
    expect(state).toBe('23514');
  });

  test('a second plan with the name of an existing one is refused', async () => {
    const state = await sqlState(
      f.admin.query(`INSERT INTO plans (name, ${COLUMNS.join(', ')}) VALUES ('free', 1, 1, 1, 1)`),
    );
    expect(state).toBe('23505');
  });

  test('an account inserted as the application role without naming a plan is on free', async () => {
    const c = await connect(f.db.appUrl);
    try {
      const { rows } = await c.query(INSERT_ACCOUNT, [`${randomUUID()}@example.test`]);
      const read = await f.admin.query('SELECT plan_name FROM accounts WHERE id = $1', [rows[0].id]);
      expect(read.rows).toHaveLength(1);
      expect(read.rows[0].plan_name).toBe('free');
    } finally {
      await c.end();
    }
  });

  test('an account registered through the auth package is on free and limitsFor reads the shipped limits', async () => {
    const { accountId } = await a.auth.register({
      email: `${randomUUID()}@example.test`,
      password: 'correct horse battery',
    });
    const read = await a.admin.query('SELECT plan_name FROM accounts WHERE id = $1', [accountId]);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0].plan_name).toBe('free');
    const plans = require('../src').createPlans({ databaseUrl: a.db.appUrl });
    try {
      const limits = await plans.limitsFor(accountId);
      expect(limits).toMatchObject({
        plan: 'free',
        maxPdfBytes: 26214400,
        maxTextBytes: 170000,
        maxPdfPages: 400,
        maxTranslationsAtOnce: 2,
      });
    } finally {
      await plans.close();
    }
  });

  test('every account has exactly one plan', async () => {
    const insert = (plan: string | null) =>
      f.admin.query(
        "INSERT INTO accounts (id, email, password_hash, created_at, plan_name) VALUES (gen_random_uuid(), $1, 'x', now(), $2)",
        [`${randomUUID()}@example.test`, plan],
      );
    expect(await sqlState(insert(null))).toBe('23502');
    expect(await sqlState(insert('nonexistent'))).toBe('23503');
    await f.newAccount();
    expect(await sqlState(f.admin.query("DELETE FROM plans WHERE name = 'free'"))).toBe('23503');
  });

  test('the application role cannot change plans or the plan of an account', async () => {
    const c = await f.appClient();
    const accountId = await f.newAccount();
    expect(
      await sqlState(
        c.query(`INSERT INTO plans (name, ${COLUMNS.join(', ')}) VALUES ($1, 1, 1, 1, 1)`, [
          `plan-${randomUUID()}`,
        ]),
      ),
    ).toBe('42501');
    expect(
      await sqlState(c.query("UPDATE plans SET max_pdf_pages = 9999 WHERE name = 'free'")),
    ).toBe('42501');
    expect(await sqlState(c.query("DELETE FROM plans WHERE name = 'free'"))).toBe('42501');
    expect(
      await sqlState(c.query("UPDATE accounts SET plan_name = 'free' WHERE id = $1", [accountId])),
    ).toBe('42501');
    const count = await c.query('SELECT count(*)::int AS n FROM plans');
    expect(count.rows[0].n).toBe(1);
    const free = await f.admin.query("SELECT max_pdf_pages FROM plans WHERE name = 'free'");
    expect(free.rows).toHaveLength(1);
    expect(Number(free.rows[0].max_pdf_pages)).toBe(400);
  });

  test('a second run of the migration step keeps a changed free plan and adds no row', async () => {
    const db = await migratedDatabase();
    try {
      const admin = await connect(db.adminUrl);
      try {
        await admin.query("UPDATE plans SET max_pdf_pages = 77 WHERE name = 'free'");
        const step = await runMigrationStep({ url: db.migratorUrl });
        expect(step.code).toBe(0);
        const { rows } = await admin.query(
          'SELECT count(*)::int AS n, min(max_pdf_pages) AS pages FROM plans',
        );
        expect(rows[0].n).toBe(1);
        expect(Number(rows[0].pages)).toBe(77);
      } finally {
        await admin.end();
      }
    } finally {
      await db.drop();
    }
  }, 180000);

  test('the plans migration folder is dated after the accounts folder', () => {
    const dir = path.resolve(__dirname, '../../db/prisma/migrations');
    const folders = fs.readdirSync(dir).filter((name) => /^\d{14}_plans$/.test(name));
    expect(folders).toHaveLength(1);
    expect(folders[0] > '20261211120000_accounts').toBe(true);
  });
});
