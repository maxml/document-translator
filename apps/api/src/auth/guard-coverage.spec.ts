import { randomUUID } from 'node:crypto';
import { startApiFixture, call, webSignIn, routeTable, type ApiFixture } from './test-helpers';
import { newAccount, setAccount } from '../../../../packages/auth/src/test-helpers';

type Route = { method: string; path: string };
type Cookies = { user?: string; admin?: string };

const PUBLIC_PAIRS = new Set([
  'GET /healthz', 'GET /healthz/live', 'GET /healthz/ready',
  'POST /auth/register', 'POST /auth/session', 'POST /admin/session',
]);
const AUTH_PAIRS = ['GET /healthz', 'POST /auth/register', 'POST /auth/session', 'DELETE /auth/session', 'GET /auth/me', 'POST /admin/session', 'DELETE /admin/session', 'GET /admin/me'];
const UUID = '3f2a9c1e-7b5d-4e8a-9a61-0c2d4f6a8b10';
const isPublic = (r: Route) => r.path.startsWith('/docs') || PUBLIC_PAIRS.has(r.method + ' ' + r.path);
const isMcp = (r: Route) => r.path === '/mcp' || r.path.startsWith('/mcp/');
const concrete = (path: string) => path.replace(/:[A-Za-z0-9_]+/g, UUID).replace(/\*$/, 'x');
const key = (r: Route) => `${r.method} ${r.path}`;

describe('every route except the public list resolves its principal through the guard', () => {
  let f: ApiFixture;
  let routes: Route[];

  beforeAll(async () => {
    f = await startApiFixture({ authOptions: { blockCheckIntervalMs: 0 } });
    routes = routeTable(f);
  });
  afterAll(async () => {
    await f.stop();
  });

  const guarded = () => routes.filter((r) => !isPublic(r));
  const hit = (r: Route, cookies?: Cookies, headers?: Record<string, string>) =>
    call(f, {
      method: r.method,
      url: concrete(r.path),
      body: ['POST', 'PUT', 'PATCH'].includes(r.method) ? {} : undefined,
      cookies,
      headers,
    });

  test('the route table is real', () => {
    expect(routes.length).toBeGreaterThanOrEqual(12);
    const missing = AUTH_PAIRS.filter((p) => !routes.some((r) => key(r) === p));
    expect(missing).toEqual([]);
    expect(guarded().length).toBeGreaterThanOrEqual(4);
  });

  test('every route not in the public list refuses a request with no session', async () => {
    const web = guarded().filter((r) => !isMcp(r));
    expect(web.length).toBeGreaterThanOrEqual(4);
    const failures: string[] = [];
    const cookieSets: Array<Cookies | undefined> = [
      undefined,
      { user: 'x', admin: 'x' },
      { user: randomUUID(), admin: randomUUID() },
    ];
    for (const r of web) {
      for (const cookies of cookieSets) {
        const res = await hit(r, cookies);
        if (res.status !== 401 || res.json?.code !== 'unauthenticated') failures.push(`${key(r)} -> ${res.status}`);
      }
    }
    for (const r of guarded()) {
      const res = await hit(r, undefined, { 'x-user-id': randomUUID(), authorization: 'Bearer abc' });
      // The MCP endpoint answers every HTTP method; Fastify refuses the unusual ones (QUERY) at the body parser, before
      // any handler or the guard runs, so nothing is served. A token that does not resolve is 401 on every served method.
      if (res.status !== 401 && !(isMcp(r) && res.status === 400)) failures.push(`${key(r)} (forged headers) -> ${res.status}`);
    }
    expect(failures).toEqual([]);
    expect(f.usersCalls()).toBe(0);
  }, 60000);

  test("every route not in the public list refuses a blocked account's live session at the guard", async () => {
    const u = await newAccount(f);
    const adm = await newAccount(f, { role: 'admin' });
    const tokenU = await webSignIn(f, u, 'user');
    const tokenAdm = await webSignIn(f, adm, 'admin');
    await setAccount(f, u.accountId, { blocked_at: f.clock.now() });
    await setAccount(f, adm.accountId, { blocked_at: f.clock.now() });
    const web = guarded().filter((r) => !isMcp(r));
    expect(web.length).toBeGreaterThanOrEqual(4);
    const failures: string[] = [];
    for (const r of web) {
      let blocked = 0;
      for (const cookies of [{ user: tokenU }, { admin: tokenAdm }]) {
        const res = await hit(r, cookies);
        if (res.status === 403 && res.json?.code === 'account_blocked') blocked++;
        else if (res.status !== 401) failures.push(`${key(r)} -> ${res.status} ${res.json?.code}`);
      }
      if (blocked < 1) failures.push(`${key(r)} never reached the block check`);
    }
    expect(failures).toEqual([]);
    expect(f.usersCalls()).toBe(0);
  }, 60000);

  test('the same routes answer an unblocked, signed-in account (the loop is not refusing everything)', async () => {
    const a2 = await newAccount(f);
    const adm2 = await newAccount(f, { role: 'admin' });
    const user = await webSignIn(f, a2, 'user');
    const admin = await webSignIn(f, adm2, 'admin');
    const get = (url: string, cookies: Cookies) => call(f, { method: 'GET', url, cookies });
    const me = await get('/auth/me', { user });
    expect(me.status).toBe(200);
    expect(me.json.accountId).toBe(a2.accountId);
    expect((await get('/admin/me', { admin })).status).toBe(200);
    expect((await get('/admin/me', { user })).status).toBe(401);
    expect((await get('/auth/me', { admin })).status).toBe(401);
    const publicGets = routes.filter((r) => r.method === 'GET' && isPublic(r) && !r.path.startsWith('/docs') && r.path !== '/healthz/ready');
    expect(publicGets.length).toBeGreaterThanOrEqual(2);
    const unauthorized: string[] = [];
    for (const r of publicGets) {
      const res = await hit(r);
      if (res.status === 401) unauthorized.push(key(r));
    }
    expect(unauthorized).toEqual([]);
  }, 60000);

  test('public routes carry no session requirement but do not leak', async () => {
    for (const url of ['/healthz', '/healthz/live']) {
      expect((await call(f, { method: 'GET', url })).status).toBe(200);
    }
    const res = await call(f, { method: 'POST', url: '/auth/session', body: {} });
    expect([400, 401]).toContain(res.status);
  });
});
