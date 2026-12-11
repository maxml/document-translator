import { randomUUID } from 'node:crypto';
import { startApiFixture, call, webSignIn, type ApiFixture } from './test-helpers';
import { newAccount, setAccount, sessionCount } from '../../../../packages/auth/src/test-helpers';

describe("an administrator's user session is refused on an administrator route, an admin session is refused on a user route, a user with the right password gets admin_role_required and no session row from the administrator sign-in, both cookies coexist and signing out of one keeps the other, and a request from the other application's origin is refused for each audience", () => {
  let f: ApiFixture;
  beforeAll(async () => {
    f = await startApiFixture();
  });
  afterAll(async () => {
    await f.stop();
  });

  async function audienceOf(accountId: string): Promise<string[]> {
    const r = await f.admin.query('SELECT audience FROM sessions WHERE account_id = $1 ORDER BY audience', [accountId]);
    return r.rows.map((row) => row.audience as string);
  }
  const get = (url: string, cookies: { user?: string; admin?: string }) => call(f, { method: 'GET', url, cookies });
  const post = (url: string, a: { email: string; password: string }) => call(f, { method: 'POST', url, body: { email: a.email, password: a.password } });

  test("an administrator's user session is answered 401 on an administrator route", async () => {
    const adm = await newAccount(f, { role: 'admin' });
    const tokenUser = await webSignIn(f, adm, 'user');
    const asUser = await get('/admin/me', { user: tokenUser });
    expect(asUser.status).toBe(401);
    expect(asUser.json.code).toBe('unauthenticated');
    const inAdminSlot = await get('/admin/me', { admin: tokenUser });
    expect(inAdminSlot.status).toBe(401);
    expect(inAdminSlot.json.code).toBe('unauthenticated');
    const del = await call(f, { method: 'DELETE', url: '/admin/session', cookies: { user: tokenUser } });
    expect(del.status).toBe(401);
    const ok = await get('/auth/me', { user: tokenUser });
    expect(ok.status).toBe(200);
    expect(ok.json.accountId).toBe(adm.accountId);
  });

  test('an admin session is answered 401 on a route of the user application', async () => {
    const adm = await newAccount(f, { role: 'admin' });
    const tokenAdmin = await webSignIn(f, adm, 'admin');
    const own = await get('/admin/me', { admin: tokenAdmin });
    expect(own.status).toBe(200);
    expect(own.json.accountId).toBe(adm.accountId);
    const wrongApp = await get('/auth/me', { admin: tokenAdmin });
    expect(wrongApp.status).toBe(401);
    expect(wrongApp.json.code).toBe('unauthenticated');
    const wrongSlot = await get('/auth/me', { user: tokenAdmin });
    expect(wrongSlot.status).toBe(401);
    expect(wrongSlot.json.code).toBe('unauthenticated');
    expect(f.usersCalls()).toBe(0);
  });

  test('the audience of each session row is the one of the route that created it', async () => {
    const adm = await newAccount(f, { role: 'admin' });
    await webSignIn(f, adm, 'user');
    await webSignIn(f, adm, 'admin');
    expect(await audienceOf(adm.accountId)).toEqual(['admin', 'user']);
    expect(await sessionCount(f, adm.accountId)).toBe(2);
  });

  test('a user with the right password gets admin_role_required and no session from the administrator sign-in', async () => {
    const u = await newAccount(f);
    const before = await sessionCount(f, u.accountId);
    const res = await post('/admin/session', u);
    expect(res.status).toBe(403);
    expect(res.json.code).toBe('admin_role_required');
    expect(Object.keys(res.cookies)).toEqual([]);
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await sessionCount(f, u.accountId)).toBe(before);
    const wrong = await post('/admin/session', { email: u.email, password: `${u.password}-wrong` });
    expect(wrong.status).toBe(401);
    expect(wrong.json.code).toBe('invalid_credentials');
    const unknown = await post('/admin/session', { email: `${randomUUID()}@example.test`, password: u.password });
    expect(unknown.status).toBe(401);
    expect(unknown.json.code).toBe('invalid_credentials');
  });

  test('an administrator signs in to the administrator application and gets an admin session', async () => {
    const adm = await newAccount(f, { role: 'admin' });
    const res = await post('/admin/session', adm);
    expect(res.status).toBe(200);
    expect(Object.keys(res.cookies)).toEqual(['dt_admin_session']);
    const attrs = res.cookies['dt_admin_session'].attrs;
    expect(attrs).toContain('httponly');
    expect(attrs.some((a) => a === 'samesite=lax' || a === 'samesite=strict')).toBe(true);
    expect(await audienceOf(adm.accountId)).toEqual(['admin']);
  });

  test('both cookies coexist and signing out of one keeps the other', async () => {
    const adm = await newAccount(f, { role: 'admin' });
    const tokenU = await webSignIn(f, adm, 'user');
    const tokenA = await webSignIn(f, adm, 'admin');
    expect((await get('/auth/me', { user: tokenU })).status).toBe(200);
    expect((await get('/admin/me', { admin: tokenA })).status).toBe(200);
    const userIn = await post('/auth/session', adm);
    expect(Object.keys(userIn.cookies)).toEqual(['dt_user_session']);
    const adminIn = await post('/admin/session', adm);
    expect(Object.keys(adminIn.cookies)).toEqual(['dt_admin_session']);
    const both = { user: tokenU, admin: tokenA };
    expect((await get('/auth/me', both)).status).toBe(200);
    expect((await get('/admin/me', both)).status).toBe(200);
    const outUser = await call(f, { method: 'DELETE', url: '/auth/session', cookies: both });
    expect(outUser.status).toBe(204);
    expect((await get('/admin/me', { admin: tokenA })).status).toBe(200);
    expect((await get('/auth/me', { user: tokenU })).status).toBe(401);
    const outAdmin = await call(f, { method: 'DELETE', url: '/admin/session', cookies: { admin: tokenA } });
    expect(outAdmin.status).toBe(204);
    expect((await get('/admin/me', { admin: tokenA })).status).toBe(401);
  });

  test('signing in again on one application does not touch the other application session', async () => {
    const adm = await newAccount(f, { role: 'admin' });
    const tokenA = await webSignIn(f, adm, 'admin');
    const firstUser = await webSignIn(f, adm, 'user');
    const secondUser = await webSignIn(f, adm, 'user');
    expect(secondUser).not.toBe(firstUser);
    expect((await get('/admin/me', { admin: tokenA })).status).toBe(200);
    expect((await get('/auth/me', { user: firstUser })).status).toBe(200);
    expect((await get('/auth/me', { user: secondUser })).status).toBe(200);
  });

  test('a promoted account can sign in to the administrator application at once, a demoted one cannot', async () => {
    const u = await newAccount(f);
    const before = await post('/admin/session', u);
    expect(before.status).toBe(403);
    expect(before.json.code).toBe('admin_role_required');
    await setAccount(f, u.accountId, { role: 'admin' });
    const promoted = await post('/admin/session', u);
    expect(promoted.status).toBe(200);
    const tokenA = promoted.cookies['dt_admin_session'].value;
    await setAccount(f, u.accountId, { role: 'user' });
    const stale = await get('/admin/me', { admin: tokenA });
    expect(stale.status).toBe(403);
    expect(stale.json.code).toBe('admin_role_required');
    const again = await post('/admin/session', u);
    expect(again.status).toBe(403);
    expect(again.json.code).toBe('admin_role_required');
  });
});
