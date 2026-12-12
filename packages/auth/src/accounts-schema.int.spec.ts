import { migratedDatabase, connect, runMigrationStep, type TestDb } from '../../db/test/helpers/database';
import { insertJob, tableNames } from '../../db/test/helpers/rows';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { repoRoot } from '../../db/test/helpers/env';

describe('accounts migration', () => {
  let db!: TestDb;
  let admin!: Awaited<ReturnType<typeof connect>>;
  let app!: Awaited<ReturnType<typeof connect>>;

  beforeAll(async () => {
    db = await migratedDatabase();
    admin = await connect(db.adminUrl);
    app = await connect(db.appUrl);
  });
  afterAll(async () => {
    await Promise.all([admin.end(), app.end()]);
    await db.drop();
  });

  async function addAccount(c: Awaited<ReturnType<typeof connect>>, email: string, role?: string) {
    const result = await c.query<{ id: string }>(
      `INSERT INTO accounts (email, password_hash${role ? ', role' : ''})
       VALUES ($1, 'x'${role ? ', $2' : ''}) RETURNING id`,
      role ? [email, role] : [email],
    );
    return result.rows[0].id;
  }

  async function addSession(accountId: string, tokenHash: string, audience: string | null = 'user') {
    const result = await admin.query<{ id: string }>(
      `INSERT INTO sessions (id, token_hash, account_id, audience, expires_at)
       VALUES (gen_random_uuid(), $1, $2, $3, now() + interval '1 day') RETURNING id`,
      [tokenHash, accountId, audience],
    );
    return result.rows[0].id;
  }

  async function code(p: Promise<unknown>): Promise<string | undefined> {
    try {
      await p;
      return 'resolved';
    } catch (error) {
      return (error as { code?: string }).code;
    }
  }

  test('creates the tables accounts and sessions', async () => {
    expect(await tableNames(admin)).toEqual(expect.arrayContaining(['accounts', 'sessions']));
    const columns = async (table: string) => {
      const result = await admin.query(
        `SELECT column_name, data_type, is_nullable FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [table],
      );
      return result.rows.map((r) => `${r.column_name}:${r.data_type}:${r.is_nullable}`).sort();
    };
    expect(await columns('accounts')).toEqual(expect.arrayContaining([
      'blocked_at:timestamp with time zone:YES',
      'created_at:timestamp with time zone:NO',
      'email:text:NO',
      'id:uuid:NO',
      'password_hash:text:NO',
      'role:text:NO',
    ]));
    expect(await columns('sessions')).toEqual(expect.arrayContaining([
      'account_id:uuid:NO',
      'audience:text:NO',
      'created_at:timestamp with time zone:NO',
      'expires_at:timestamp with time zone:NO',
      'id:uuid:NO',
      'token_hash:text:NO',
    ]));
  });

  test('role defaults to user and accepts only user and admin', async () => {
    const defaultId = await addAccount(admin, `${crypto.randomUUID()}@example.test`);
    const row = await admin.query('SELECT role, blocked_at FROM accounts WHERE id = $1', [defaultId]);
    expect(row.rows[0]).toEqual({ role: 'user', blocked_at: null });
    expect(await addAccount(admin, `${crypto.randomUUID()}@example.test`, 'admin')).toEqual(expect.any(String));
    expect(await code(admin.query(
      "INSERT INTO accounts (email, password_hash, role) VALUES ($1, 'x', 'owner')",
      [`${crypto.randomUUID()}@example.test`],
    ))).toBe('23514');
    expect(await code(admin.query(
      'INSERT INTO accounts (email, password_hash, role) VALUES ($1, $2, NULL)',
      [`${crypto.randomUUID()}@example.test`, 'x'],
    ))).toBe('23502');
  });

  test('email is unique ignoring case', async () => {
    await addAccount(admin, 'Dup@Example.test');
    expect(await code(admin.query(
      "INSERT INTO accounts (email, password_hash) VALUES ('dup@example.test', 'x')",
    ))).toBe('23505');
    expect(await addAccount(admin, `${crypto.randomUUID()}@example.test`)).toEqual(expect.any(String));
  });

  test('sessions: audience, token hash and account are enforced', async () => {
    const accountId = await addAccount(admin, `${crypto.randomUUID()}@example.test`);
    expect(await addSession(accountId, crypto.randomUUID(), 'user')).toEqual(expect.any(String));
    expect(await addSession(accountId, crypto.randomUUID(), 'admin')).toEqual(expect.any(String));
    expect(await code(addSession(accountId, crypto.randomUUID(), 'root'))).toBe('23514');
    expect(await code(addSession(accountId, crypto.randomUUID(), null))).toBe('23502');
    const tokenHash = crypto.randomUUID();
    await addSession(accountId, tokenHash);
    expect(await code(addSession(accountId, tokenHash))).toBe('23505');
    expect(await code(addSession(crypto.randomUUID(), crypto.randomUUID()))).toBe('23503');
  });

  test('jobs.account_id now references accounts', async () => {
    expect(await code(insertJob(admin, { account_id: crypto.randomUUID() }))).toBe('23503');
    const accountId = await addAccount(admin, `${crypto.randomUUID()}@example.test`);
    expect(await insertJob(admin, { account_id: accountId })).toEqual(expect.any(String));
  });

  test('the accounts folder is dated after the core folders', async () => {
    const migrations = fs.readdirSync(path.join(repoRoot, 'packages/db/prisma/migrations'));
    const folders = migrations.filter((name) => name.endsWith('_accounts'));
    expect(folders).toHaveLength(1);
    const accountsFolder = folders[0];
    // The accounts folder alters the tables of the first core folders, so those must come first. Core folders added
    // later (documents, translation) are dated after it and do not depend on its order.
    const prerequisites = migrations.filter((name) => ['_tables_core', '_roles_and_functions_core', '_job_guards_core'].some((suffix) => name.endsWith(suffix)));
    expect(prerequisites).toHaveLength(3);
    for (const core of prerequisites) {
      expect(core < accountsFolder).toBe(true);
    }
    expect(fs.existsSync(path.join(repoRoot, 'packages/db/prisma/schema/accounts.prisma'))).toBe(true);
  });

  test('the application role can use the tables but cannot change the audience of a session', async () => {
    const accountId = crypto.randomUUID();
    await expect(app.query(
      'INSERT INTO accounts (id, email, password_hash) VALUES ($1, $2, $3)',
      [accountId, `${crypto.randomUUID()}@example.test`, 'x'],
    )).resolves.toBeDefined();
    const sessionId = crypto.randomUUID();
    await expect(app.query(
      `INSERT INTO sessions (id, token_hash, account_id, audience, expires_at)
       VALUES ($1, $2, $3, 'user', now() + interval '1 day')`,
      [sessionId, crypto.randomUUID(), accountId],
    )).resolves.toBeDefined();
    const updateCode = await code(app.query("UPDATE sessions SET audience = 'admin' WHERE id = $1", [sessionId]));
    expect(updateCode).toEqual(expect.any(String));
    expect(updateCode).not.toBe('resolved');
    const row = await admin.query('SELECT audience FROM sessions WHERE id = $1', [sessionId]);
    expect(row.rows[0].audience).toBe('user');
    const count = await app.query('SELECT count(*)::int AS count FROM accounts WHERE id = $1', [accountId]);
    expect(typeof count.rows[0].count).toBe('number');
    expect(count.rows[0].count).toBe(1);
  });

  test('a second run of the step is a no-op that keeps the rows', async () => {
    const accountId = await addAccount(admin, `${crypto.randomUUID()}@example.test`);
    const sessionId = await addSession(accountId, crypto.randomUUID());
    const accountBefore = await admin.query('SELECT id, email FROM accounts WHERE id = $1', [accountId]);
    const sessionBefore = await admin.query('SELECT id, token_hash, account_id, audience FROM sessions WHERE id = $1', [sessionId]);
    const result = await runMigrationStep({ url: db.migratorUrl });
    expect(result.code).toBe(0);
    expect(result.signal).toBeNull();
    const accountAfter = await admin.query('SELECT id, email FROM accounts WHERE id = $1', [accountId]);
    const sessionAfter = await admin.query('SELECT id, token_hash, account_id, audience FROM sessions WHERE id = $1', [sessionId]);
    expect(accountAfter.rows[0]).toEqual(accountBefore.rows[0]);
    expect(sessionAfter.rows[0]).toEqual(sessionBefore.rows[0]);
  });
});
