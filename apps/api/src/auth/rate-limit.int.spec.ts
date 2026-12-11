import { randomUUID } from 'node:crypto';
import { newAccount, sessionCount } from '../../../../packages/auth/src/test-helpers';
import { startApiFixture, call, type ApiFixture } from './test-helpers';

type Rate = { perAccount: number; perAddress: number; windowMs: number };
type Extra = { remoteAddress?: string; headers?: Record<string, string>; url?: string };
type Res = Awaited<ReturnType<typeof call>>;

const rate = (o: Partial<Rate> = {}): Rate => ({ perAccount: 3, perAddress: 50, windowMs: 60000, ...o });
const unknownEmail = () => `${randomUUID()}@example.test`;

describe('attempts over the limit get 429 before the password is checked', () => {
  jest.setTimeout(60000);
  let base: ApiFixture;
  beforeAll(async () => {
    base = await startApiFixture();
  });
  afterAll(async () => {
    await base.stop();
  });

  async function withApp(loginRate: Rate, fn: (f: ApiFixture) => Promise<void>) {
    const f = await startApiFixture({ share: base, authOptions: { loginRate } });
    try {
      await fn(f);
    } finally {
      await f.stop();
    }
  }
  const attempt = (f: ApiFixture, email: string, password: string, extra: Extra = {}): Promise<Res> =>
    call(f, { method: 'POST', url: extra.url ?? '/auth/session', body: { email, password }, remoteAddress: extra.remoteAddress, headers: extra.headers });
  const retryAfter = (res: Res) => Number(res.headers['retry-after']);
  const expectLimited = (res: Res) => {
    expect(res.status).toBe(429);
    expect(res.json.code).toBe('rate_limited');
    expect(Number.isInteger(retryAfter(res))).toBe(true);
    expect(retryAfter(res)).toBeGreaterThanOrEqual(1);
    expect(retryAfter(res)).toBeLessThanOrEqual(60);
    expect(Object.keys(res.cookies)).toEqual([]);
  };
  const expectBad = (res: Res) => {
    expect(res.status).toBe(401);
    expect(res.json.code).toBe('invalid_credentials');
  };

  test('the attempt after the per-account limit gets 429 with Retry-After and costs no comparison', () =>
    withApp(rate(), async (f) => {
      const a = await newAccount(base);
      const from = { remoteAddress: '10.0.0.5' };
      for (let i = 0; i < 3; i++) expectBad(await attempt(f, a.email, `wrong password ${i}`, from));
      const v = f.hasherCalls.verify;
      expect(v).toBeGreaterThanOrEqual(3);
      for (let i = 4; i <= 5; i++) {
        expectLimited(await attempt(f, a.email, a.password, from));
        expect(f.hasherCalls.verify).toBe(v);
      }
    }));

  test('a successful sign-in counts toward the limit and other accounts are not affected', () =>
    withApp(rate({ perAccount: 2 }), async (f) => {
      const x = await newAccount(base);
      const y = await newAccount(base);
      const from = { remoteAddress: '10.0.1.1' };
      expect((await attempt(f, x.email, x.password, from)).status).toBe(200);
      expectBad(await attempt(f, x.email, 'not the password', from));
      expectLimited(await attempt(f, x.email, x.password, from));
      expect((await attempt(f, y.email, y.password, from)).status).toBe(200);
    }));

  test('attempts for an unknown email are limited too (no enumeration by speed)', () =>
    withApp(rate({ perAccount: 2 }), async (f) => {
      const email = unknownEmail();
      const from = { remoteAddress: '10.0.2.1' };
      expectBad(await attempt(f, email, 'whatever password', from));
      expectBad(await attempt(f, email, 'whatever password', from));
      expectLimited(await attempt(f, email, 'whatever password', from));
    }));

  test('the limit is per address as well', () =>
    withApp(rate({ perAccount: 1000, perAddress: 3 }), async (f) => {
      const from = { remoteAddress: '10.0.0.7' };
      for (let i = 0; i < 3; i++) expectBad(await attempt(f, unknownEmail(), 'whatever password', from));
      const fourth = unknownEmail();
      const v = f.hasherCalls.verify;
      expectLimited(await attempt(f, fourth, 'whatever password', from));
      expect(f.hasherCalls.verify).toBe(v);
      expectBad(await attempt(f, fourth, 'whatever password', { remoteAddress: '10.0.0.8' }));
    }));

  test('a spoofed X-Forwarded-For does not reset the address limit', () =>
    withApp(rate({ perAccount: 1000, perAddress: 3 }), async (f) => {
      const remoteAddress = '10.0.0.9';
      for (let i = 0; i < 3; i++) expectBad(await attempt(f, unknownEmail(), 'whatever password', { remoteAddress }));
      const res = await attempt(f, unknownEmail(), 'whatever password', {
        remoteAddress,
        headers: { 'x-forwarded-for': '203.0.113.77', 'x-real-ip': '203.0.113.77' },
      });
      expectLimited(res);
    }));

  test('the window ends: attempts are accepted again', () =>
    withApp(rate(), async (f) => {
      const a = await newAccount(base);
      const from = { remoteAddress: '10.0.3.1' };
      for (let i = 0; i < 3; i++) expectBad(await attempt(f, a.email, `wrong password ${i}`, from));
      expectLimited(await attempt(f, a.email, a.password, from));
      base.clock.advance(60001);
      const res = await attempt(f, a.email, a.password, from);
      expect(res.status).toBe(200);
      expect(res.cookies.dt_user_session?.value).toBeTruthy();
    }));

  test('Retry-After tells how long is left', () =>
    withApp(rate(), async (f) => {
      const a = await newAccount(base);
      const from = { remoteAddress: '10.0.4.1' };
      for (let i = 0; i < 3; i++) expectBad(await attempt(f, a.email, `wrong password ${i}`, from));
      base.clock.advance(20000);
      const res = await attempt(f, a.email, a.password, from);
      expectLimited(res);
      expect(retryAfter(res)).toBeGreaterThanOrEqual(39);
      expect(retryAfter(res)).toBeLessThanOrEqual(41);
    }));

  test('the administrator sign-in shares the account limit and is refused before the role check', () =>
    withApp(rate(), async (f) => {
      const user = await newAccount(base);
      const admin = await newAccount(base, { role: 'admin' });
      const from = { remoteAddress: '10.0.5.1', url: '/admin/session' };
      for (let i = 0; i < 3; i++) expectBad(await attempt(f, user.email, `wrong password ${i}`, from));
      const v = f.hasherCalls.verify;
      expectLimited(await attempt(f, user.email, user.password, from));
      expect(f.hasherCalls.verify).toBe(v);

      const door = (url: string) => ({ remoteAddress: '10.0.5.2', url });
      expectBad(await attempt(f, admin.email, 'wrong one', door('/auth/session')));
      expectBad(await attempt(f, admin.email, 'wrong two', door('/admin/session')));
      expectBad(await attempt(f, admin.email, 'wrong three', door('/auth/session')));
      expectLimited(await attempt(f, admin.email, admin.password, door('/admin/session')));
      expectLimited(await attempt(f, admin.email, admin.password, door('/auth/session')));
    }));

  test('a refused attempt creates no session', () =>
    withApp(rate(), async (f) => {
      const a = await newAccount(base);
      const other = await newAccount(base);
      const from = { remoteAddress: '10.0.6.1' };
      for (let i = 0; i < 3; i++) expectBad(await attempt(f, a.email, `wrong password ${i}`, from));
      expectLimited(await attempt(f, a.email, a.password, from));
      expect(await sessionCount(base, a.accountId)).toBe(0);
      expect((await attempt(f, other.email, other.password, from)).status).toBe(200);
      expect(await sessionCount(base, other.accountId)).toBe(1);
    }));
});
