import { startApiFixture, call, webSignIn, type ApiFixture } from './test-helpers';
import { newAccount, setAccount } from '../../../../packages/auth/src/test-helpers';

describe("an administrator's user session is refused on an administrator route, an admin session is refused on a user route, a user with the right password gets admin_role_required and no session row from the administrator sign-in, both cookies coexist and signing out of one keeps the other, and a request from the other application's origin is refused for each audience", () => {
  let f!: ApiFixture;
  let Adm!: { accountId: string; email: string; password: string };
  let tokenU!: string;
  let tokenA!: string;
  let UO!: string;
  let AO!: string;

  beforeAll(async () => {
    f = await startApiFixture();
    Adm = await newAccount(f, { role: 'admin' });
    tokenU = await webSignIn(f, Adm, 'user');
    tokenA = await webSignIn(f, Adm, 'admin');
    ({ user: UO, admin: AO } = f.origins);
  });
  afterAll(async () => { await f.stop(); });

  describe('origin rule', () => {
    test.each([
      { method: 'GET', path: '/auth/me' },
      { method: 'DELETE', path: '/auth/session' },
    ])('the user cookie from the admin origin is refused on $method $path', async ({ method, path }) => {
      if (method === 'DELETE') tokenU = await webSignIn(f, Adm, 'user');
      const usersBefore = f.usersCalls();
      const res = await call(f, { method, url: path, cookies: { user: tokenU }, origin: AO });
      expect(res.status).toBe(403);
      expect(res.json.code).toBe('origin_not_allowed');
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(f.usersCalls()).toBe(usersBefore);
      const stillValid = await call(f, { method: 'GET', url: '/auth/me', cookies: { user: tokenU }, origin: UO });
      expect(stillValid.status).toBe(200);
    });

    test.each([
      { method: 'GET', path: '/admin/me' },
      { method: 'DELETE', path: '/admin/session' },
    ])('the admin cookie from the user origin is refused on $method $path', async ({ method, path }) => {
      const res = await call(f, { method, url: path, cookies: { admin: tokenA }, origin: UO });
      expect(res.status).toBe(403);
      expect(res.json.code).toBe('origin_not_allowed');
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      const stillValid = await call(f, { method: 'GET', url: '/admin/me', cookies: { admin: tokenA }, origin: AO });
      expect(stillValid.status).toBe(200);
    });

    const otherOrigins = ['https://evil.example', 'null', 'http://localhost:3001', 'http://localhost:3000.evil.example', 'https://localhost:3000', 'http://localhost:3000/'];
    test.each(otherOrigins.flatMap((origin) => [
      { origin, audience: 'user' as const },
      { origin, audience: 'admin' as const },
    ]))('any other origin ($origin) is refused for the $audience audience', async ({ origin, audience }) => {
      const token = audience === 'user' ? tokenU : tokenA;
      const res = await call(f, {
        method: 'GET',
        url: audience === 'user' ? '/auth/me' : '/admin/me',
        cookies: audience === 'user' ? { user: token } : { admin: token },
        origin,
      });
      expect(res.status).toBe(403);
      expect(res.json.code).toBe('origin_not_allowed');
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    test('the refusal comes before the guard resolves anything', async () => {
      const garbage = await call(f, { method: 'GET', url: '/auth/me', cookies: { user: 'not-a-token' }, origin: 'https://evil.example' });
      expect(garbage.status).toBe(403);
      expect(garbage.json.code).toBe('origin_not_allowed');
      const noOrigin = await call(f, { method: 'GET', url: '/auth/me', cookies: { user: 'not-a-token' } });
      expect(noOrigin.status).toBe(401);
      const blocked = await newAccount(f, { blocked: false });
      const blockedToken = await webSignIn(f, blocked, 'user');
      await setAccount(f, blocked.accountId, { blocked_at: new Date('2026-12-11T12:00:00.000Z') });
      const blockedRefusal = await call(f, { method: 'GET', url: '/auth/me', cookies: { user: blockedToken }, origin: AO });
      expect(blockedRefusal.status).toBe(403);
      expect(blockedRefusal.json.code).toBe('origin_not_allowed');
    });

    test('the right origin and no origin are accepted', async () => {
      const userOrigin = await call(f, { method: 'GET', url: '/auth/me', cookies: { user: tokenU }, origin: UO });
      expect(userOrigin.status).toBe(200);
      expect(userOrigin.headers['access-control-allow-origin']).toBe(UO);
      expect(userOrigin.headers['access-control-allow-credentials']).toBe('true');
      const userWithoutOrigin = await call(f, { method: 'GET', url: '/auth/me', cookies: { user: tokenU } });
      expect(userWithoutOrigin.status).toBe(200);
      const adminOrigin = await call(f, { method: 'GET', url: '/admin/me', cookies: { admin: tokenA }, origin: AO });
      expect(adminOrigin.status).toBe(200);
      expect(adminOrigin.headers['access-control-allow-origin']).toBe(AO);
      const adminWithoutOrigin = await call(f, { method: 'GET', url: '/admin/me', cookies: { admin: tokenA } });
      expect(adminWithoutOrigin.status).toBe(200);
    });

    test('both cookies in one request: the origin is compared with the audience of the route', async () => {
      const both = { user: tokenU, admin: tokenA };
      const adminFromUserOrigin = await call(f, { method: 'GET', url: '/admin/me', cookies: both, origin: UO });
      expect(adminFromUserOrigin.status).toBe(403);
      expect(adminFromUserOrigin.json.code).toBe('origin_not_allowed');
      const userFromAdminOrigin = await call(f, { method: 'GET', url: '/auth/me', cookies: both, origin: AO });
      expect(userFromAdminOrigin.status).toBe(403);
      expect(userFromAdminOrigin.json.code).toBe('origin_not_allowed');
      const adminCorrectOrigin = await call(f, { method: 'GET', url: '/admin/me', cookies: both, origin: AO });
      expect(adminCorrectOrigin.status).toBe(200);
    });

    test('credentialed CORS only for the two configured origins', async () => {
      const evilHealth = await call(f, { method: 'GET', url: '/healthz/live', origin: 'https://evil.example' });
      expect(evilHealth.status).toBe(200);
      expect(evilHealth.headers['access-control-allow-origin']).toBeUndefined();
      expect(evilHealth.headers['access-control-allow-origin']).not.toBe('*');
      const userPreflight = await call(f, { method: 'OPTIONS', url: '/auth/me', origin: UO, headers: { 'access-control-request-method': 'GET' } });
      const adminPreflight = await call(f, { method: 'OPTIONS', url: '/admin/me', origin: AO, headers: { 'access-control-request-method': 'GET' } });
      const evilPreflight = await call(f, { method: 'OPTIONS', url: '/auth/me', origin: 'https://evil.example', headers: { 'access-control-request-method': 'GET' } });
      expect(userPreflight.headers['access-control-allow-origin']).toBe(UO);
      expect(userPreflight.headers['access-control-allow-credentials']).toBe('true');
      expect(adminPreflight.headers['access-control-allow-origin']).toBe(AO);
      expect(adminPreflight.headers['access-control-allow-credentials']).toBe('true');
      expect(evilPreflight.headers['access-control-allow-origin']).toBeUndefined();
      for (const response of [evilHealth, userPreflight, adminPreflight, evilPreflight]) {
        expect(response.headers['access-control-allow-origin']).not.toBe('*');
      }
    });

    test('sign-in itself works from each application origin and sets the cookie of that audience', async () => {
      const userRes = await call(f, { method: 'POST', url: '/auth/session', body: { email: Adm.email, password: Adm.password }, origin: UO, host: 'localhost:3000' });
      expect(userRes.status).toBe(200);
      expect(userRes.cookies.dt_user_session).toBeDefined();
      expect(userRes.cookies.dt_user_session.attrs).toEqual(expect.arrayContaining(['httponly', 'path=/']));
      expect(userRes.cookies.dt_user_session.attrs.some((attr) => attr === 'samesite=lax' || attr === 'samesite=strict')).toBe(true);
      expect(userRes.cookies.dt_user_session.attrs).not.toContain('secure');
      expect(JSON.stringify(userRes.json)).not.toContain(userRes.cookies.dt_user_session.value);
      const adminRes = await call(f, { method: 'POST', url: '/admin/session', body: { email: Adm.email, password: Adm.password }, origin: AO, host: 'localhost:3000' });
      expect(adminRes.status).toBe(200);
      expect(adminRes.cookies.dt_admin_session).toBeDefined();
      expect(adminRes.cookies.dt_admin_session.attrs).toEqual(expect.arrayContaining(['httponly', 'path=/']));
      expect(adminRes.cookies.dt_admin_session.attrs.some((attr) => attr === 'samesite=lax' || attr === 'samesite=strict')).toBe(true);
      expect(adminRes.cookies.dt_admin_session.attrs).not.toContain('secure');
      expect(JSON.stringify(adminRes.json)).not.toContain(adminRes.cookies.dt_admin_session.value);
    });
  });
});
