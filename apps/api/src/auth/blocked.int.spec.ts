import { startApiFixture, call, webSignIn, routeTable, type ApiFixture } from './test-helpers';
import { newAccount, setAccount, sessionCount } from '../../../../packages/auth/src/test-helpers';

describe('a live session is refused after the account is blocked', () => {
  let base: ApiFixture;
  let cached: ApiFixture;

  beforeAll(async () => {
    base = await startApiFixture({ authOptions: { blockCheckIntervalMs: 0 } });
    cached = await startApiFixture({ share: base });
  });

  afterAll(async () => {
    await cached.stop();
    await base.stop();
  });

  const meUser = (f: ApiFixture, user: string) =>
    call(f, { method: 'GET', url: '/auth/me', cookies: { user } });
  const meAdmin = (f: ApiFixture, admin: string) =>
    call(f, { method: 'GET', url: '/admin/me', cookies: { admin } });
  const blockNow = (f: ApiFixture, accountId: string) =>
    setAccount(f, accountId, { blocked_at: f.clock.now() });

  test('the very next request of an already authenticated user is refused', async () => {
    const acc = await newAccount(base);
    const token = await webSignIn(base, acc, 'user');
    expect((await meUser(base, token)).status).toBe(200);
    const usersBefore = base.usersCalls();
    await blockNow(base, acc.accountId);
    const res = await meUser(base, token);
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('account_blocked');
    expect(base.usersCalls()).toBe(usersBefore);
  });

  test('the same for an administrator on an administrator route', async () => {
    const acc = await newAccount(base, { role: 'admin' });
    const token = await webSignIn(base, acc, 'admin');
    expect((await meAdmin(base, token)).status).toBe(200);
    await blockNow(base, acc.accountId);
    const res = await meAdmin(base, token);
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('account_blocked');
  });

  test.each([
    ['user', 'GET', '/auth/me'],
    ['user', 'DELETE', '/auth/session'],
    ['admin', 'GET', '/admin/me'],
    ['admin', 'DELETE', '/admin/session'],
  ] as const)('every method and every audience route is refused for the blocked account (%s %s %s)', async (audience, method, url) => {
    const acc = await newAccount(base, { role: 'admin' });
    const token = await webSignIn(base, acc, audience);
    const cookies = audience === 'user' ? { user: token } : { admin: token };
    const before = await call(base, { method: 'GET', url: audience === 'user' ? '/auth/me' : '/admin/me', cookies });
    expect(before.status).toBe(200);
    await blockNow(base, acc.accountId);
    const res = await call(base, { method, url, cookies });
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('account_blocked');
  });

  test('with the default interval the block is seen once the interval has passed', async () => {
    const acc = await newAccount(cached);
    const token = await webSignIn(cached, acc, 'user');
    expect((await meUser(cached, token)).status).toBe(200);
    await blockNow(cached, acc.accountId);
    cached.clock.advance(15001);
    const res = await meUser(cached, token);
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('account_blocked');
  });

  test('a blocked account cannot sign in and gets no session', async () => {
    const user = await newAccount(base, { blocked: true });
    const admin = await newAccount(base, { role: 'admin', blocked: true });
    const asUser = await call(base, { method: 'POST', url: '/auth/session', body: { email: user.email, password: user.password } });
    expect(asUser.status).toBe(403);
    expect(asUser.json.code).toBe('account_blocked');
    expect(asUser.cookies).toEqual({});
    const asAdmin = await call(base, { method: 'POST', url: '/admin/session', body: { email: admin.email, password: admin.password } });
    expect(asAdmin.status).toBe(403);
    expect(asAdmin.json.code).toBe('account_blocked');
    expect(asAdmin.cookies).toEqual({});
    expect(await sessionCount(base, user.accountId)).toBe(0);
    expect(await sessionCount(base, admin.accountId)).toBe(0);
  });

  test('the legacy users routes are behind the guard for a blocked account too', async () => {
    const user = await newAccount(base);
    const admin = await newAccount(base, { role: 'admin' });
    const cookies = { user: await webSignIn(base, user, 'user'), admin: await webSignIn(base, admin, 'admin') };
    await blockNow(base, user.accountId);
    await blockNow(base, admin.accountId);
    const usersBefore = base.usersCalls();
    // The route may be removed by the implementation; guard-coverage.spec.ts walks every route that exists.
    if (routeTable(base).some((r) => r.method === 'GET' && r.path === '/api/users')) {
      const res = await call(base, { method: 'GET', url: '/api/users', cookies });
      expect(res.status).toBe(403);
      expect(res.json.code).toBe('account_blocked');
    }
    expect(base.usersCalls()).toBe(usersBefore);
  });

  test('an unblocked account works again', async () => {
    const acc = await newAccount(base);
    const token = await webSignIn(base, acc, 'user');
    await blockNow(base, acc.accountId);
    await setAccount(base, acc.accountId, { blocked_at: null });
    expect((await meUser(base, token)).status).toBe(200);
  });

  test('one account blocked does not block another', async () => {
    const first = await newAccount(base);
    const second = await newAccount(base);
    const t1 = await webSignIn(base, first, 'user');
    const t2 = await webSignIn(base, second, 'user');
    await blockNow(base, first.accountId);
    expect((await meUser(base, t1)).status).toBe(403);
    expect((await meUser(base, t2)).status).toBe(200);
  });

  test('an unreachable database never lets a request through', async () => {
    const g = await startApiFixture({ authOptions: { blockCheckIntervalMs: 0 } });
    try {
      const acc = await newAccount(g);
      const token = await webSignIn(g, acc, 'user');
      expect((await meUser(g, token)).status).toBe(200);
      await g.db.drop();
      const res = await meUser(g, token);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(g.usersCalls()).toBe(0);
    } finally {
      await g.stop();
    }
  });
});
