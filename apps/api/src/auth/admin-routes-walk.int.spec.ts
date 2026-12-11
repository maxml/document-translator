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
    f = await startApiFixture({ authOptions: { blockCheckIntervalMs: 0 } });
  });
  afterAll(async () => {
    await f.stop();
  });

  test('the routes that accept an admin session are all refused with admin_role_required after a demotion', async () => {
    const routes = routeTable(f).filter(
      (r) => !r.path.startsWith('/docs') && !PUBLIC_PAIRS.has(`${r.method} ${r.path}`) && r.path !== '/mcp' && !r.path.startsWith('/mcp/'),
    );
    const adm = await newAccount(f, { role: 'admin' });
    const admin = await webSignIn(f, adm, 'admin');
    const hit = (r: { method: string; path: string }) =>
      call(f, {
        method: r.method,
        url: concrete(r.path),
        body: ['POST', 'PUT', 'PATCH'].includes(r.method) ? {} : undefined,
        cookies: { admin },
      });

    // Which routes belong to the admin audience is read from the running app: they do not answer 401 to an admin session.
    const adminRoutes = [];
    for (const r of routes) {
      if ((await hit(r)).status !== 401) adminRoutes.push(r);
    }
    expect(adminRoutes.map((r) => `${r.method} ${r.path}`)).toEqual(
      expect.arrayContaining(['GET /walk-probe/read', 'POST /walk-probe/write', 'DELETE /walk-probe/item', 'GET /admin/me']),
    );

    await setAccount(f, adm.accountId, { role: 'user' });
    const failures: string[] = [];
    for (const r of adminRoutes) {
      const res = await hit(r);
      if (res.status !== 403 || res.json?.code !== 'admin_role_required') failures.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(failures).toEqual([]);
  }, 60000);
});
