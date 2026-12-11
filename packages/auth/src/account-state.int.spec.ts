import { randomUUID } from 'node:crypto';
import {
  startAuthFixture,
  newAccount,
  setAccount,
  sessionCount,
  type AuthFixture,
} from './test-helpers';
import { requireAdministrator } from './index';

async function rejectionCode(p: Promise<unknown>): Promise<unknown> {
  try {
    await p;
    return 'resolved';
  } catch (error) {
    return (error as { code?: unknown }).code;
  }
}

const BLOCKED_AT = new Date('2026-12-11T10:15:30.123Z');

describe('the block state and role read back after a restart, a user is refused with admin_role_required, and an administrator whose role was changed to user is refused on the next call with the session still valid', () => {
  let f: AuthFixture;

  beforeAll(async () => {
    f = await startAuthFixture();
  });
  afterAll(async () => {
    await f.stop();
  });

  async function signedIn(a: { email: string; password: string }, audience: 'user' | 'admin') {
    const { token } = await f.auth.signIn({ email: a.email, password: a.password, audience });
    return { token, principal: await f.auth.resolvePrincipal(token, audience) };
  }

  test('a new account reads back as not blocked with role user', async () => {
    const { accountId } = await newAccount(f);
    expect(await f.auth.readAccountState(accountId)).toEqual({ blocked: false, blockedAt: null, role: 'user' });
    expect(await f.auth.readAccountState(randomUUID())).toBeNull();
  });

  test('blocked_at and role read back exactly', async () => {
    const { accountId } = await newAccount(f);
    await setAccount(f, accountId, { role: 'admin', blocked_at: BLOCKED_AT });
    const state = await f.auth.readAccountState(accountId);
    expect(state?.blocked).toBe(true);
    expect(state?.role).toBe('admin');
    expect(state?.blockedAt).toBeInstanceOf(Date);
    expect(state?.blockedAt?.getTime()).toBe(BLOCKED_AT.getTime());
  });

  test('the state survives a restart that kills every database connection of the application', async () => {
    const g = await startAuthFixture();
    try {
      const blocked = await newAccount(g);
      const clean = await newAccount(g);
      await setAccount(g, blocked.accountId, { role: 'admin', blocked_at: BLOCKED_AT });
      await g.admin.query(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'app' AND datname = $1",
        [g.db.name],
      );
      await g.auth.close();
      const second = g.extraAuth();
      const state = await second.readAccountState(blocked.accountId);
      expect(state?.blocked).toBe(true);
      expect(state?.role).toBe('admin');
      expect(state?.blockedAt?.getTime()).toBe(BLOCKED_AT.getTime());
      expect(await second.readAccountState(clean.accountId)).toEqual({ blocked: false, blockedAt: null, role: 'user' });
    } finally {
      await g.stop();
    }
  });

  test('requireAdministrator passes an administrator and refuses a user', async () => {
    const admin = await newAccount(f, { role: 'admin' });
    const user = await newAccount(f);
    const { principal: adminPrincipal } = await signedIn(admin, 'admin');
    expect(await rejectionCode(requireAdministrator(adminPrincipal))).toBe('resolved');
    const { principal: userPrincipal } = await signedIn(user, 'user');
    expect(await rejectionCode(requireAdministrator(userPrincipal))).toBe('admin_role_required');
  });

  const notAdministrators: Array<[string, () => Promise<unknown>]> = [
    ['null', async () => null],
    ['undefined', async () => undefined],
    ['an empty object', async () => ({})],
    ['an unknown account', async () => ({ accountId: randomUUID(), audience: 'admin' })],
    [
      'a forged role on the principal of a user account',
      async () => ({ accountId: (await newAccount(f)).accountId, audience: 'admin', role: 'admin' }),
    ],
  ];

  test.each(notAdministrators)(
    'requireAdministrator refuses anything that is not a real administrator: %s',
    async (_name, make) => {
      const principal = await make();
      expect(await rejectionCode(requireAdministrator(principal as never))).toBe('admin_role_required');
    },
  );

  test('an administrator demoted to user is refused on the next call although the session is still valid', async () => {
    const admin = await newAccount(f, { role: 'admin' });
    const { token, principal } = await signedIn(admin, 'admin');
    expect(await rejectionCode(requireAdministrator(principal))).toBe('resolved');

    await setAccount(f, admin.accountId, { role: 'user' });

    expect(await rejectionCode(requireAdministrator(principal))).toBe('admin_role_required');
    const fresh = await f.auth.resolvePrincipal(token, 'admin');
    expect(fresh.accountId).toBe(admin.accountId);
    expect(await rejectionCode(requireAdministrator(fresh))).toBe('admin_role_required');

    await setAccount(f, admin.accountId, { role: 'admin' });
    expect(await rejectionCode(requireAdministrator(principal))).toBe('resolved');
  });

  test('a user sign-in with audience admin is refused and leaves no session', async () => {
    const user = await newAccount(f);
    const before = await sessionCount(f, user.accountId);
    const refused = f.auth.signIn({ email: user.email, password: user.password, audience: 'admin' });
    expect(await rejectionCode(refused)).toBe('admin_role_required');
    expect(await sessionCount(f, user.accountId)).toBe(before);

    const admin = await newAccount(f, { role: 'admin' });
    const wrong = f.auth.signIn({ email: admin.email, password: `${admin.password}-wrong`, audience: 'admin' });
    expect(await rejectionCode(wrong)).toBe('invalid_credentials');
  });
});
