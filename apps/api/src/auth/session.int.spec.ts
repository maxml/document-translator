import { createHash, randomUUID } from 'node:crypto';
import { startApiFixture, call, webSignIn, type ApiFixture } from './test-helpers';
import { newAccount } from '../../../../packages/auth/src/test-helpers';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const uniqueEmail = () => `${randomUUID()}@example.test`;

async function allRowsText(f: ApiFixture): Promise<string> {
  const tables = await f.admin.query(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'",
  );
  const parts: string[] = [];
  for (const { table_name } of tables.rows) {
    const r = await f.admin.query(`SELECT row_to_json(t)::text AS r FROM "${table_name}" t`);
    parts.push(...r.rows.map((x) => x.r as string));
  }
  return parts.join('\n');
}

describe('no plaintext password or session token is stored and the cookie flags are set', () => {
  let f: ApiFixture;
  beforeAll(async () => {
    f = await startApiFixture();
  });
  afterAll(async () => {
    await f.stop();
  });

  const register = (email: string, password: string) =>
    call(f, { method: 'POST', url: '/auth/register', body: { email, password } });
  const signIn = (email: string, password: string, host?: string) =>
    call(f, { method: 'POST', url: '/auth/session', body: { email, password }, host });
  const countAccounts = async (email: string) =>
    (await f.admin.query('SELECT count(*)::int AS n FROM accounts WHERE lower(email) = $1', [email.toLowerCase()])).rows[0].n as number;
  const sessionRows = async (accountId: string) =>
    (await f.admin.query('SELECT * FROM sessions WHERE account_id = $1', [accountId])).rows;

  test('registration stores a normalized email and always role user', async () => {
    const id = randomUUID();
    const res = await call(f, {
      method: 'POST',
      url: '/auth/register',
      body: { email: `  ${id}.Mixed.Case@Example.TEST `, password: 'correct horse battery', role: 'admin' },
    });
    expect(res.status).toBe(201);
    expect(res.json.accountId).toMatch(UUID);
    const row = (await f.admin.query('SELECT email, role, blocked_at FROM accounts WHERE id = $1', [res.json.accountId])).rows[0];
    expect(row).toEqual({ email: `${id}.mixed.case@example.test`, role: 'user', blocked_at: null });
  });

  test('registration refuses a duplicate email in any letter case and a short password', async () => {
    const email = uniqueEmail();
    expect((await register(email, 'correct horse battery')).status).toBe(201);
    const dup = await register(email.toUpperCase(), 'correct horse battery');
    expect(dup.status).toBe(409);
    expect(dup.json.code).toBe('email_taken');
    expect(await countAccounts(email)).toBe(1);
    const fresh = uniqueEmail();
    const short = await register(fresh, 'short');
    expect(short.status).toBe(400);
    expect(short.json.code).toBe('invalid_input');
    expect(await countAccounts(fresh)).toBe(0);
  });

  test.each([
    ['localhost:4000', false],
    ['127.0.0.1:4000', false],
    ['translator.example.com', true],
  ])('sign-in sets an HttpOnly SameSite cookie, Secure only away from localhost (host %s)', async (host, secure) => {
    const a = await newAccount(f);
    const res = await signIn(a.email, a.password, host);
    expect(res.status).toBe(200);
    const cookie = res.cookies.dt_user_session;
    expect(cookie.value.length).toBeGreaterThan(0);
    expect(cookie.attrs).toEqual(expect.arrayContaining(['httponly', 'path=/']));
    expect(cookie.attrs.some((x) => x === 'samesite=lax' || x === 'samesite=strict')).toBe(true);
    expect(cookie.attrs.includes('secure')).toBe(secure);
    expect(res.json.accountId).toBe(a.accountId);
    expect(res.text).not.toContain(cookie.value);
  });

  test.each(['a wrong password', 'an unknown email'])(
    'wrong password and unknown email give 401 invalid_credentials and no cookie (%s)',
    async (kind) => {
      const a = await newAccount(f);
      const res = kind === 'a wrong password' ? await signIn(a.email, 'not the password') : await signIn(uniqueEmail(), a.password);
      expect(res.status).toBe(401);
      expect(res.json.code).toBe('invalid_credentials');
      expect(Object.keys(res.cookies)).toEqual([]);
    },
  );

  test('the cookie token is random and authenticates', async () => {
    const a = await newAccount(f);
    const first = (await signIn(a.email, a.password)).cookies.dt_user_session.value;
    const second = (await signIn(a.email, a.password)).cookies.dt_user_session.value;
    expect(first).not.toBe(second);
    expect(first.length).toBeGreaterThanOrEqual(32);
    expect(second.length).toBeGreaterThanOrEqual(32);
    const me = await call(f, { method: 'GET', url: '/auth/me', cookies: { user: first } });
    expect(me.status).toBe(200);
    expect(me.json.accountId).toBe(a.accountId);
    const tampered = first.slice(0, -1) + (first.endsWith('A') ? 'B' : 'A');
    const bad = await call(f, { method: 'GET', url: '/auth/me', cookies: { user: tampered } });
    expect(bad.status).toBe(401);
    expect(bad.json.code).toBe('unauthenticated');
  });

  test('no plaintext password and no plaintext session token in any table', async () => {
    const email = uniqueEmail();
    const password = 'Zx9-unique-plain-pass';
    const reg = await register(email, password);
    expect(reg.status).toBe(201);
    const token = (await signIn(email, password)).cookies.dt_user_session.value;
    const text = await allRowsText(f);
    expect(text).toContain(email);
    const encodings = ['hex', 'base64', 'base64url'] as const;
    for (const needle of [password, token, ...encodings.map((e) => Buffer.from(token).toString(e))]) {
      expect(text).not.toContain(needle);
    }
    const account = (await f.admin.query('SELECT password_hash FROM accounts WHERE id = $1', [reg.json.accountId])).rows[0];
    expect(account.password_hash).not.toBe(password);
    expect(account.password_hash).toMatch(/^(\$argon2id\$|\$scrypt\$|scrypt\$)/);
    const rows = await sessionRows(reg.json.accountId);
    expect(rows).toHaveLength(1);
    expect(rows[0].audience).toBe('user');
    expect(rows[0].token_hash).not.toBe(token);
    const digests = encodings.map((e) => createHash('sha256').update(token).digest(e));
    expect(digests).toContain(rows[0].token_hash);
  });

  test('the password hash is salted', async () => {
    const a = await newAccount(f, { password: 'same password for both' });
    const b = await newAccount(f, { password: 'same password for both' });
    const hashes = (await f.admin.query('SELECT password_hash FROM accounts WHERE id = ANY($1::uuid[])', [[a.accountId, b.accountId]])).rows;
    expect(hashes).toHaveLength(2);
    expect(hashes[0].password_hash).not.toBe(hashes[1].password_hash);
  });

  test('sign-out deletes the session and the cookie stops working', async () => {
    const a = await newAccount(f);
    const token = await webSignIn(f, a, 'user');
    expect(await sessionRows(a.accountId)).toHaveLength(1);
    const out = await call(f, { method: 'DELETE', url: '/auth/session', cookies: { user: token } });
    expect(out.status).toBe(204);
    const c = out.cookies.dt_user_session;
    expect(c).toBeDefined();
    const cleared =
      c.value === '' ||
      c.attrs.includes('max-age=0') ||
      c.attrs.some((x) => x.startsWith('expires=') && Date.parse(x.slice('expires='.length)) < Date.now());
    expect(cleared).toBe(true);
    expect(await sessionRows(a.accountId)).toHaveLength(0);
    const me = await call(f, { method: 'GET', url: '/auth/me', cookies: { user: token } });
    expect(me.status).toBe(401);
  });

  test('a session expires after its lifetime', async () => {
    const a = await newAccount(f);
    const token = await webSignIn(f, a, 'user');
    const rows = await sessionRows(a.accountId);
    expect(rows).toHaveLength(1);
    expect(rows[0].expires_at.getTime() - f.clock.now().getTime()).toBe(7 * DAY_MS);
    expect((await call(f, { method: 'GET', url: '/auth/me', cookies: { user: token } })).status).toBe(200);
    f.clock.advance(7 * DAY_MS);
    expect((await call(f, { method: 'GET', url: '/auth/me', cookies: { user: token } })).status).toBe(401);
  });

  test('nothing secret reaches the log', async () => {
    const g = await startApiFixture({ logLevel: 'debug', share: f });
    try {
      const email = uniqueEmail();
      const password = 'Qw8-never-in-logs';
      const reg = await call(g, { method: 'POST', url: '/auth/register', body: { email, password } });
      expect(reg.status).toBe(201);
      const token = await webSignIn(g, { email, password }, 'user');
      const accountId = reg.json.accountId;
      const hash = (await f.admin.query('SELECT password_hash FROM accounts WHERE id = $1', [accountId])).rows[0].password_hash;
      const tokenHash = (await sessionRows(accountId))[0].token_hash;
      expect((await call(g, { method: 'GET', url: '/auth/me', cookies: { user: token } })).status).toBe(200);
      expect((await call(g, { method: 'DELETE', url: '/auth/session', cookies: { user: token } })).status).toBe(204);
      const wrong = 'Wrong-pass-not-in-logs';
      expect((await call(g, { method: 'POST', url: '/auth/session', body: { email, password: wrong } })).status).toBe(401);
      const logs = g.logs();
      expect(logs.length).toBeGreaterThan(0);
      for (const secret of [password, wrong, token, hash, tokenHash]) {
        expect(secret.length).toBeGreaterThan(0);
        expect(logs).not.toContain(secret);
      }
    } finally {
      await g.stop();
    }
  });
});
