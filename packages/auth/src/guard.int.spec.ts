import { createHash, randomUUID } from 'node:crypto';
import { startAuthFixture, newAccount, setAccount, sessionCount, type AuthFixture } from './test-helpers';

describe('the guard function resolvePrincipal and the sign-in/sign-out functions', () => {
  let base: AuthFixture;
  beforeAll(async () => { base = await startAuthFixture(); });
  afterAll(async () => { await base.stop(); });

  async function code(p: Promise<unknown>): Promise<unknown> {
    try {
      await p;
      return 'resolved';
    } catch (error) {
      return (error as { code?: string }).code;
    }
  }
  const uniqueEmail = () => `${createHash('sha256').update(randomUUID()).digest('hex')}@example.test`;

  test.each([
    [null, 'user'], [null, 'admin'],
    [undefined, 'user'], [undefined, 'admin'],
    ['', 'user'], ['', 'admin'],
    ['not-a-token', 'user'], ['not-a-token', 'admin'],
    [randomUUID(), 'user'], [randomUUID(), 'admin'],
  ] as const)('no session or invalid token is unauthenticated (%p, %p)', async (token, audience) => {
    expect(await code(base.auth.resolvePrincipal(token, audience))).toBe('unauthenticated');
  });

  test('a signed-in session resolves only for its audience', async () => {
    const account = await newAccount(base);
    const token = (await base.auth.signIn({ email: account.email, password: account.password, audience: 'user' })).token;
    expect(await base.auth.resolvePrincipal(token, 'user')).toEqual({ accountId: account.accountId, audience: 'user' });
    expect(await code(base.auth.resolvePrincipal(token, 'admin'))).toBe('unauthenticated');
    const admin = await newAccount(base, { role: 'admin' });
    const adminToken = (await base.auth.signIn({ email: admin.email, password: admin.password, audience: 'admin' })).token;
    expect(await code(base.auth.resolvePrincipal(adminToken, 'user'))).toBe('unauthenticated');
    expect(await base.auth.resolvePrincipal(adminToken, 'admin')).toEqual({ accountId: admin.accountId, audience: 'admin' });
  });

  test('a session expires at the configured lifetime', async () => {
    const auth = base.extraAuth({ sessionTtlMs: 60000 });
    const account = await newAccount(base);
    const { token, expiresAt } = await auth.signIn({ email: account.email, password: account.password, audience: 'user' });
    expect(expiresAt.getTime() - base.clock.now().getTime()).toBe(60000);
    base.clock.advance(59999);
    await expect(auth.resolvePrincipal(token, 'user')).resolves.toEqual({ accountId: account.accountId, audience: 'user' });
    base.clock.advance(1);
    expect(await code(auth.resolvePrincipal(token, 'user'))).toBe('unauthenticated');
  });

  test('the default lifetime is seven days', async () => {
    const account = await newAccount(base);
    const signed = await base.auth.signIn({ email: account.email, password: account.password, audience: 'user' });
    const { rows } = await base.admin.query<{ expires_at: Date }>('SELECT expires_at FROM sessions WHERE account_id = $1', [account.accountId]);
    expect(rows[0].expires_at.getTime() - base.clock.now().getTime()).toBe(7 * 24 * 3600 * 1000);
    expect(signed.expiresAt).toEqual(rows[0].expires_at);
  });

  test('a block is seen on the very next call when the interval is 0', async () => {
    const auth = base.extraAuth({ blockCheckIntervalMs: 0 });
    const account = await newAccount(base);
    const token = (await auth.signIn({ email: account.email, password: account.password, audience: 'user' })).token;
    await expect(auth.resolvePrincipal(token, 'user')).resolves.toBeDefined();
    await setAccount(base, account.accountId, { blocked_at: base.clock.now() });
    expect(await code(auth.resolvePrincipal(token, 'user'))).toBe('account_blocked');
  });

  test('with no interval configured a block is seen on the very next call (the default is 0)', async () => {
    const account = await newAccount(base);
    const token = (await base.auth.signIn({ email: account.email, password: account.password, audience: 'user' })).token;
    await expect(base.auth.resolvePrincipal(token, 'user')).resolves.toBeDefined();
    await setAccount(base, account.accountId, { blocked_at: base.clock.now() });
    // No clock advance: a default that caches for seconds would still serve this call.
    expect(await code(base.auth.resolvePrincipal(token, 'user'))).toBe('account_blocked');
  });

  test.each([15000, 60000])('a block is seen after the configured interval at the latest (%i ms)', async (interval) => {
    const auth = base.extraAuth({ blockCheckIntervalMs: interval });
    const account = await newAccount(base);
    const token = (await auth.signIn({ email: account.email, password: account.password, audience: 'user' })).token;
    await auth.resolvePrincipal(token, 'user');
    await setAccount(base, account.accountId, { blocked_at: base.clock.now() });
    base.clock.advance(interval + 1);
    expect(await code(auth.resolvePrincipal(token, 'user'))).toBe('account_blocked');
  });

  test('a block is not cached positively and can be lifted', async () => {
    const auth = base.extraAuth({ blockCheckIntervalMs: 0 });
    const account = await newAccount(base);
    const token = (await auth.signIn({ email: account.email, password: account.password, audience: 'user' })).token;
    await setAccount(base, account.accountId, { blocked_at: base.clock.now() });
    expect(await code(auth.resolvePrincipal(token, 'user'))).toBe('account_blocked');
    await setAccount(base, account.accountId, { blocked_at: null });
    await expect(auth.resolvePrincipal(token, 'user')).resolves.toEqual({ accountId: account.accountId, audience: 'user' });
  });

  test('a second instance sees a block at once', async () => {
    const account = await newAccount(base);
    const token = (await base.auth.signIn({ email: account.email, password: account.password, audience: 'user' })).token;
    const second = base.extraAuth();
    await expect(second.resolvePrincipal(token, 'user')).resolves.toBeDefined();
    await setAccount(base, account.accountId, { blocked_at: base.clock.now() });
    const third = base.extraAuth();
    expect(await code(third.resolvePrincipal(token, 'user'))).toBe('account_blocked');
  });

  test('an unreachable database is refused, never allowed', async () => {
    const g = await startAuthFixture();
    try {
      const auth = g.extraAuth({ blockCheckIntervalMs: 0 });
      const account = await newAccount(g);
      const token = (await auth.signIn({ email: account.email, password: account.password, audience: 'user' })).token;
      await auth.resolvePrincipal(token, 'user');
      await g.db.drop();
      g.clock.advance(20000);
      await expect(auth.resolvePrincipal(token, 'user')).rejects.toBeDefined();
    } finally {
      await g.stop();
    }
  });

  test('sign-out deletes that session only', async () => {
    const account = await newAccount(base);
    const first = (await base.auth.signIn({ email: account.email, password: account.password, audience: 'user' })).token;
    const second = (await base.auth.signIn({ email: account.email, password: account.password, audience: 'user' })).token;
    await base.auth.signOut(first);
    expect(await code(base.auth.resolvePrincipal(first, 'user'))).toBe('unauthenticated');
    await expect(base.auth.resolvePrincipal(second, 'user')).resolves.toEqual({ accountId: account.accountId, audience: 'user' });
    expect(await sessionCount(base, account.accountId)).toBe(1);
  });

  test('wrong password and unknown email give the same error and create no session', async () => {
    const account = await newAccount(base);
    expect(await code(base.auth.signIn({ email: account.email, password: 'incorrect password', audience: 'user' }))).toBe('invalid_credentials');
    expect(await code(base.auth.signIn({ email: uniqueEmail(), password: account.password, audience: 'user' }))).toBe('invalid_credentials');
    expect(await sessionCount(base, account.accountId)).toBe(0);
  });

  test('sign-in of a blocked account is refused and creates no session', async () => {
    const account = await newAccount(base, { blocked: true });
    expect(await code(base.auth.signIn({ email: account.email, password: account.password, audience: 'user' }))).toBe('account_blocked');
    expect(await sessionCount(base, account.accountId)).toBe(0);
  });

  test('admin sign-in checks the password before requiring the admin role', async () => {
    const account = await newAccount(base);
    expect(await code(base.auth.signIn({ email: account.email, password: 'incorrect password', audience: 'admin' }))).toBe('invalid_credentials');
    expect(await code(base.auth.signIn({ email: account.email, password: account.password, audience: 'admin' }))).toBe('admin_role_required');
    expect(await sessionCount(base, account.accountId)).toBe(0);
  });

  test('passwords are stored as distinct hashes and checked against the supplied password', async () => {
    const password = 'correct horse battery';
    const a = await newAccount(base, { password });
    const b = await newAccount(base, { password });
    const { rows } = await base.admin.query<{ password_hash: string }>(
      'SELECT password_hash FROM accounts WHERE id = ANY($1::uuid[])',
      [[a.accountId, b.accountId]],
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].password_hash).not.toBe(rows[1].password_hash);
    await expect(base.auth.signIn({ email: a.email, password, audience: 'user' })).resolves.toMatchObject({ accountId: a.accountId });
    expect(await code(base.auth.signIn({ email: a.email, password: `${password}x`, audience: 'user' }))).toBe('invalid_credentials');
  });
});
