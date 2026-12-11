import { randomUUID } from 'node:crypto';
import { Controller, Get, Module } from '@nestjs/common';
import { Audience } from './audience';
import { startApiFixture, call, webSignIn, type ApiFixture } from './test-helpers';
import { newAccount, setAccount } from '../../../../packages/auth/src/test-helpers';

// Review round 1 of DT-043. The ticket says the administrator routes of later tickets "declare the audience
// admin and add no check of their own", and that the role is read from the account row on every call. This
// controller is such a route: it declares the admin audience and does nothing else. It is added to the
// running app through the generated module barrel, the same way a later feature module arrives.
@Controller('review-probe')
class ReviewProbeController {
  @Get('admin-only')
  @Audience('admin')
  adminOnly(): { ok: true } {
    return { ok: true };
  }
}

@Module({ controllers: [ReviewProbeController] })
class ReviewProbeModule {}

jest.doMock('../generated/modules', () => {
  const actual = jest.requireActual('../generated/modules');
  return {
    featureModules: [
      ...actual.featureModules,
      { id: 'review-probe', path: 'apps/api/src/review-probe/review-probe.module.ts', module: { ReviewProbeModule } },
    ],
  };
});

describe('review r1: an administrator route that adds no check of its own answers an administrator only', () => {
  let f: ApiFixture;

  beforeAll(async () => {
    f = await startApiFixture({ authOptions: { blockCheckIntervalMs: 0 } });
  });
  afterAll(async () => {
    await f.stop();
  });

  test('an administrator whose role was changed to user is refused on the next call with the admin session still valid', async () => {
    const adm = await newAccount(f, { role: 'admin' });
    const admin = await webSignIn(f, adm, 'admin');
    const before = await call(f, { method: 'GET', url: '/review-probe/admin-only', cookies: { admin } });
    // The route is reachable and the admin session is accepted while the role is admin.
    expect(before.status).toBe(200);

    await setAccount(f, adm.accountId, { role: 'user' });
    const after = await call(f, { method: 'GET', url: '/review-probe/admin-only', cookies: { admin } });
    expect(after.status).toBe(403);
    expect(after.json?.code).toBe('admin_role_required');
  });
});

describe('review r1: the first administrator is never silently missing', () => {
  test('when the administrator email is already taken by a user account, the start does not end with no administrator and no word about it, and the user gets no admin role', async () => {
    const email = `${randomUUID()}@example.test`;
    const seed = await startApiFixture({ env: {} });
    let started: ApiFixture | undefined;
    let startError: unknown;
    try {
      const squatter = await newAccount(seed, { email, password: 'squatter-password-1' });
      try {
        started = await startApiFixture({
          env: { FIRST_ADMIN_EMAIL: email, FIRST_ADMIN_PASSWORD: 'first-admin-pass-1' },
          logLevel: 'debug',
          share: seed,
        });
      } catch (error) {
        startError = error;
      }
      const role = (await seed.admin.query('SELECT role FROM accounts WHERE id = $1', [squatter.accountId])).rows[0].role;
      // Never hand the administrator role to an account whose password the operator did not set.
      expect(role).toBe('user');
      const admins = (await seed.admin.query("SELECT count(*)::int AS n FROM accounts WHERE role = 'admin'")).rows[0].n as number;
      const logs = started?.logs() ?? '';
      const reported = startError !== undefined || /first administrator/.test(logs.replace(/first administrator not configured/g, ''));
      // Either an administrator exists, or the start failed or logged why it created none.
      expect({ admins, reported }).not.toEqual({ admins: 0, reported: false });
    } finally {
      if (started) await started.stop();
      await seed.stop();
    }
  });
});
