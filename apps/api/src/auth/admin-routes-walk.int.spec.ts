import { Controller, Delete, Get, Module, Post } from '@nestjs/common';
import { Audience } from './audience';
import { startApiFixture, call, webSignIn, routeTable, type ApiFixture } from './test-helpers';
import { newAccount, setAccount } from '../../../../packages/auth/src/test-helpers';

// Two routes of the admin audience that add no check of their own, as the routes of later tickets will.
@Controller('walk-probe')
class WalkProbeController {
  @Get('read')
  @Audience('admin')
  read(): { ok: true } {
    return { ok: true };
  }

  @Post('write')
  @Audience('admin')
  write(): { ok: true } {
    return { ok: true };
  }

  @Delete('item')
  @Audience('admin')
  remove(): { ok: true } {
    return { ok: true };
  }
}

@Module({ controllers: [WalkProbeController] })
class WalkProbeModule {}

jest.doMock('../generated/modules', () => {
  const actual = jest.requireActual('../generated/modules');
  return {
    featureModules: [
      ...actual.featureModules,
      { id: 'walk-probe', path: 'apps/api/src/walk-probe/walk-probe.module.ts', module: { WalkProbeModule } },
    ],
  };
});

const PUBLIC_PAIRS = new Set([
  'GET /healthz', 'GET /healthz/live', 'GET /healthz/ready',
  'POST /auth/register', 'POST /auth/session', 'POST /admin/session',
]);
const UUID = '3f2a9c1e-7b5d-4e8a-9a61-0c2d4f6a8b10';
const concrete = (path: string) => path.replace(/:[A-Za-z0-9_]+/g, UUID).replace(/\*$/, 'x');

describe('every route of the admin audience refuses an administrator whose stored role is no longer admin', () => {
  let f: ApiFixture;

  beforeAll(async () => {
    f = await startApiFixture({ authOptions: { blockCheckIntervalMs: 0, loginRate: { perAccount: 1000, perAddress: 10000, windowMs: 900000 } } });
  });
  afterAll(async () => {
    await f.stop();
  });

  test('the routes that accept an admin session are all refused with admin_role_required after a demotion', async () => {
    const routes = routeTable(f).filter(
      (r) => !r.path.startsWith('/docs') && !PUBLIC_PAIRS.has(`${r.method} ${r.path}`) && r.path !== '/mcp' && !r.path.startsWith('/mcp/'),
    );
    type R = { method: string; path: string };
    const hit = (r: R, admin: string) =>
      call(f, {
        method: r.method,
        url: concrete(r.path),
        body: ['POST', 'PUT', 'PATCH'].includes(r.method) ? {} : undefined,
        cookies: { admin },
      });

    // Which routes belong to the admin audience is read from the running app: they do not answer 401 to an admin
    // session. Each route gets its own administrator and session, because a sign-out route ends the session it is given.
    const adminRoutes: Array<{ route: R; account: Awaited<ReturnType<typeof newAccount>>; admin: string }> = [];
    for (const r of routes) {
      const account = await newAccount(f, { role: 'admin' });
      const admin = await webSignIn(f, account, 'admin');
      if ((await hit(r, admin)).status !== 401) {
        const fresh = await newAccount(f, { role: 'admin' });
        adminRoutes.push({ route: r, account: fresh, admin: await webSignIn(f, fresh, 'admin') });
      }
    }
    expect(adminRoutes.map(({ route }) => `${route.method} ${route.path}`)).toEqual(
      expect.arrayContaining(['GET /walk-probe/read', 'POST /walk-probe/write', 'DELETE /walk-probe/item', 'GET /admin/me', 'DELETE /admin/session']),
    );

    const failures: string[] = [];
    for (const { route, account, admin } of adminRoutes) {
      await setAccount(f, account.accountId, { role: 'user' });
      const res = await hit(route, admin);
      if (res.status !== 403 || res.json?.code !== 'admin_role_required') failures.push(`${route.method} ${route.path} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  }, 60000);
});
