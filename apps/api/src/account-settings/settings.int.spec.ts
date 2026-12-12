import { randomUUID } from 'node:crypto';
import { seedPlan } from '../../../../packages/plans/testing';
import { startSettingsFixture, type SettingsFixture } from './test-helpers';

type RegisteredAccount = Awaited<ReturnType<SettingsFixture['register']>>;

describe("the route returns the caller's plan and limits after an API restart and nothing for an anonymous caller", () => {
  let s: SettingsFixture;
  let accountA!: RegisteredAccount;
  let accountB!: RegisteredAccount;
  let cookieA!: string;
  let cookieB!: string;

  beforeAll(async () => {
    s = await startSettingsFixture();
  });
  afterAll(() => s.stop());

  test('an anonymous caller gets 401 and no account data', async () => {
    const response = await s.get(undefined);
    expect(response.status).toBe(401);
    expect(response.json.code).toBe('unauthenticated');
    for (const key of ['email', 'plan', 'limits']) {
      expect(Object.prototype.hasOwnProperty.call(response.json, key)).toBe(false);
    }
  });

  test('a garbage cookie and a cookie of an unknown session get 401', async () => {
    for (const cookie of ['garbage', randomUUID()]) {
      const response = await s.get(cookie);
      expect(response.status).toBe(401);
      expect(response.json.code).toBe('unauthenticated');
    }
  });

  test('a signed-in account gets its e-mail, its plan name and the four limits', async () => {
    const account = await s.register();
    const response = await s.get(await s.signInCookie(account));
    expect(response.status).toBe(200);
    expect(response.json.email).toBe(account.email);
    expect(response.json.plan).toBe('free');
    expect(response.json.limits).toEqual({
      maxPdfBytes: 26214400,
      maxTextBytes: 170000,
      maxPdfPages: 400,
      maxTranslationsAtOnce: 2,
    });
  });

  test('the body is exactly the contract shape', async () => {
    const account = await s.register();
    const response = await s.get(await s.signInCookie(account));
    expect(response.status).toBe(200);
    expect(Object.keys(response.json).sort()).toEqual(['email', 'limits', 'plan']);
    expect(Object.keys(response.json.limits).sort()).toEqual([
      'maxPdfBytes',
      'maxPdfPages',
      'maxTextBytes',
      'maxTranslationsAtOnce',
    ]);
  });

  test('the limits are the ones limitsFor returns', async () => {
    const account = await s.register();
    const response = await s.get(await s.signInCookie(account));
    const expected = await s.fixture.plans.limitsFor(account.accountId);
    expect(response.status).toBe(200);
    expect(response.json.limits.maxPdfBytes).toBe(expected.maxPdfBytes);
    expect(response.json.limits.maxTextBytes).toBe(expected.maxTextBytes);
    expect(response.json.limits.maxPdfPages).toBe(expected.maxPdfPages);
    expect(response.json.limits.maxTranslationsAtOnce).toBe(expected.maxTranslationsAtOnce);
    expect(response.json.plan).toBe(expected.plan);
  });

  test('an account on a second plan sees its own plan and nothing of another account', async () => {
    await seedPlan(s.fixture.admin, 'small', {
      maxPdfBytes: 1048576,
      maxTextBytes: 50000,
      maxPdfPages: 10,
      maxTranslationsAtOnce: 1,
    });
    accountA = await s.register();
    accountB = await s.register();
    await s.fixture.admin.query("UPDATE accounts SET plan_name = 'small' WHERE id = $1", [
      accountB.accountId,
    ]);
    cookieA = await s.signInCookie(accountA);
    cookieB = await s.signInCookie(accountB);
    const responseB = await s.get(cookieB);
    expect(responseB.status).toBe(200);
    expect(responseB.json.email).toBe(accountB.email);
    expect(responseB.json.plan).toBe('small');
    expect(responseB.json.limits).toEqual({
      maxPdfBytes: 1048576,
      maxTextBytes: 50000,
      maxPdfPages: 10,
      maxTranslationsAtOnce: 1,
    });
    const responseA = await s.get(cookieA);
    expect(responseA.status).toBe(200);
    expect(responseA.json.email).toBe(accountA.email);
    expect(responseA.json.plan).toBe('free');
    expect(responseA.json.limits).toEqual({
      maxPdfBytes: 26214400,
      maxTextBytes: 170000,
      maxPdfPages: 400,
      maxTranslationsAtOnce: 2,
    });
    expect(responseB.text).not.toContain(accountA.email);
    expect(responseA.text).not.toContain(accountB.email);
  });

  test('a changed plan row shows on the next request', async () => {
    await s.fixture.admin.query("UPDATE plans SET max_pdf_pages = 55 WHERE name = 'small'");
    const changed = await s.get(cookieB);
    expect(changed.status).toBe(200);
    expect(changed.json.plan).toBe('small');
    expect(changed.json.limits.maxPdfPages).toBe(55);
    const moved = await s.register();
    await s.fixture.admin.query("UPDATE accounts SET plan_name = 'small' WHERE id = $1", [
      moved.accountId,
    ]);
    const movedCookie = await s.signInCookie(moved);
    await s.fixture.admin.query("UPDATE accounts SET plan_name = 'free' WHERE id = $1", [
      moved.accountId,
    ]);
    const movedResponse = await s.get(movedCookie);
    expect(movedResponse.status).toBe(200);
    expect(movedResponse.json.plan).toBe('free');
    expect(movedResponse.json.limits).toEqual({
      maxPdfBytes: 26214400,
      maxTextBytes: 170000,
      maxPdfPages: 400,
      maxTranslationsAtOnce: 2,
    });
  });

  test('the same answer after an API restart', async () => {
    const before = await s.get(cookieB);
    expect(before.status).toBe(200);
    expect(before.json.plan).toBe('small');
    expect(before.json.limits.maxPdfPages).toBe(55);
    await s.restart();
    const after = await s.get(cookieB);
    expect(after.status).toBe(200);
    expect(after.json).toEqual(before.json);
    const anonymous = await s.get(undefined);
    expect(anonymous.status).toBe(401);
    expect(anonymous.json.code).toBe('unauthenticated');
  });

  test.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
    'method %s on /account/settings does not exist and changes nothing',
    async (method) => {
      const response = await s.send(method, '/account/settings', cookieB, {
        plan: 'free',
        limits: { maxPdfPages: 1 },
      });
      expect([404, 405]).toContain(response.status);
      const account = await s.fixture.admin.query<{ plan_name: string }>(
        'SELECT plan_name FROM accounts WHERE id = $1',
        [accountB.accountId],
      );
      expect(account.rows[0]?.plan_name).toBe('small');
      const plan = await s.fixture.admin.query<{ max_pdf_pages: number }>(
        "SELECT max_pdf_pages FROM plans WHERE name = 'small'",
      );
      expect(plan.rows[0]?.max_pdf_pages).toBe(55);
    },
  );

  test.each(
    ['POST', 'PUT', 'PATCH'].flatMap((method) =>
      ['/account/plan', '/account/settings/plan'].map((url) => [method, url] as const),
    ),
  )('method %s on %s does not exist and changes nothing', async (method, url) => {
    const response = await s.send(method, url, cookieB, { plan: 'free' });
    expect([404, 405]).toContain(response.status);
    const account = await s.fixture.admin.query<{ plan_name: string }>(
      'SELECT plan_name FROM accounts WHERE id = $1',
      [accountB.accountId],
    );
    expect(account.rows[0]?.plan_name).toBe('small');
  });
});
