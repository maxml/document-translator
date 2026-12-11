import { migratedDatabase, connect, type TestDb } from '../../db/test/helpers/database';
import * as crypto from 'node:crypto';

// The first-administrator rule ("at most one administrator is created from the environment") rests on
// one advisory lock taken inside create_first_admin. Starting several apps at once rarely overlaps inside
// the function, so this test holds the lock itself and shows that the function waits for it.
describe('create_first_admin serializes through its advisory lock', () => {
  let db!: TestDb;
  let admin!: Awaited<ReturnType<typeof connect>>;
  let holder!: Awaited<ReturnType<typeof connect>>;
  let app!: Awaited<ReturnType<typeof connect>>;

  beforeAll(async () => {
    db = await migratedDatabase();
    admin = await connect(db.adminUrl);
    holder = await connect(db.adminUrl);
    app = await connect(db.appUrl);
  });
  afterAll(async () => {
    await Promise.all([admin.end(), holder.end(), app.end()]);
    await db.drop();
  });

  test('a call made while the lock is held by another transaction waits and creates the administrator only after release', async () => {
    await holder.query('BEGIN');
    await holder.query("SELECT pg_advisory_xact_lock(hashtext('public.create_first_admin'))");

    const email = `${crypto.randomUUID()}@example.test`;
    let finished = false;
    const call = app
      .query<{ id: string | null }>('SELECT public.create_first_admin($1, $2) AS id', [email, 'x'])
      .finally(() => {
        finished = true;
      });

    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(finished).toBe(false);
    const before = await admin.query('SELECT count(*)::int AS count FROM accounts WHERE role = $1', ['admin']);
    expect(before.rows[0].count).toBe(0);

    await holder.query('COMMIT');
    const result = await call;
    expect(result.rows[0].id).toEqual(expect.any(String));
    const after = await admin.query('SELECT count(*)::int AS count FROM accounts WHERE role = $1', ['admin']);
    expect(after.rows[0].count).toBe(1);
  });
});
