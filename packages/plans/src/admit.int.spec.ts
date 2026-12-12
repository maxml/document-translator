import { randomUUID } from 'node:crypto';

import { startPlansFixture, seedPlan, type PlansFixture } from '../testing';

type AppClient = Awaited<ReturnType<PlansFixture['appClient']>>;
type SeedState = 'received' | 'checking' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

const LIMIT = 'translations_at_once_limit';
const IN_FLIGHT = ['received', 'checking', 'queued', 'running'] as const;
const TERMINAL = ['succeeded', 'failed', 'cancelled'] as const;

let f: PlansFixture;

beforeAll(async () => {
  f = await startPlansFixture();
}, 120_000);

afterAll(async () => {
  await f?.stop();
}, 60_000);

async function outcome(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return 'admitted';
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return typeof code === 'string' ? code : 'error';
  }
}

async function withClient<T>(fn: (c: AppClient) => Promise<T>): Promise<T> {
  const c = await f.appClient();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

async function inFlight(accountId: string): Promise<number> {
  const r = await f.admin.query(
    "SELECT count(*)::int AS n FROM jobs WHERE account_id = $1 AND state IN ('received','checking','queued','running')",
    [accountId],
  );
  return r.rows[0].n;
}

async function rows(accountId: string): Promise<number> {
  const r = await f.admin.query('SELECT count(*)::int AS n FROM jobs WHERE account_id = $1', [accountId]);
  return r.rows[0].n;
}

function admitOne(accountId: string): Promise<string> {
  return withClient((c) => outcome(f.admitAndInsert(c, accountId)));
}

async function refusal(accountId: string): Promise<any> {
  try {
    await withClient((c) => f.admitAndInsert(c, accountId));
  } catch (error) {
    return error;
  }
  throw new Error('the admission was not refused');
}

async function seedRows(accountId: string, state: SeedState, n: number): Promise<void> {
  for (let i = 0; i < n; i += 1) {
    await withClient((c) => f.insertJobRow(c, accountId, state));
  }
}

async function race(accountId: string, n: number): Promise<string[]> {
  const clients = await Promise.all(Array.from({ length: n }, () => f.appClient()));
  let begun = 0;
  let release: () => void = () => undefined;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const timer = setTimeout(() => release(), 15_000);
  const afterBegin = async () => {
    begun += 1;
    if (begun === n) release();
    await barrier;
  };
  try {
    return await Promise.all(clients.map((c) => outcome(f.admitAndInsert(c, accountId, { afterBegin }))));
  } finally {
    clearTimeout(timer);
    await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
  }
}

function count(list: string[], value: string): number {
  return list.filter((x) => x === value).length;
}

describe('with two job rows in flight a third admission is refused with the limit named, five racing transactions commit two job rows, an account on a seeded plan with a limit of 10 commits ten, and an admission passes again after one job finishes, fails or is cancelled', () => {
  test('a third admission is refused with the limit named and inserts no row', async () => {
    const account = await f.newAccount();
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe(LIMIT);
    expect(await rows(account)).toBe(2);
    const error = await refusal(account);
    expect(error.code).toBe(LIMIT);
    expect(error.detail).toMatchObject({ limit: 'translations_at_once', value: 2, plan: 'free' });
    expect(await rows(account)).toBe(2);
  });

  test.each(IN_FLIGHT)('two jobs in state %s block a third admission', async (state) => {
    const account = await f.newAccount();
    await seedRows(account, state, 2);
    expect(await inFlight(account)).toBe(2);
    expect(await admitOne(account)).toBe(LIMIT);
    expect(await rows(account)).toBe(2);
  });

  test.each(TERMINAL)('jobs in state %s do not count', async (state) => {
    const account = await f.newAccount();
    await seedRows(account, state, 2);
    expect(await inFlight(account)).toBe(0);
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe(LIMIT);
    expect(await rows(account)).toBe(4);
    expect(await inFlight(account)).toBe(2);
  });

  test.each(TERMINAL)('an admission passes again after one job reaches %s', async (state) => {
    const account = await f.newAccount();
    const first = await withClient((c) => f.admitAndInsert(c, account));
    await withClient((c) => f.admitAndInsert(c, account));
    expect(await admitOne(account)).toBe(LIMIT);
    await f.moveJob(first, state);
    expect(await inFlight(account)).toBe(1);
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe(LIMIT);
    expect(await inFlight(account)).toBe(2);
  });

  test('five racing transactions commit exactly two job rows, repeated', async () => {
    const bad: Array<{ round: number; admitted: number; refused: number; rows: number }> = [];
    for (let round = 1; round <= 25; round += 1) {
      const account = await f.newAccount();
      const outcomes = await race(account, 5);
      const admitted = count(outcomes, 'admitted');
      const refused = count(outcomes, LIMIT);
      const total = await rows(account);
      if (admitted !== 2 || refused !== 3 || total !== 2) bad.push({ round, admitted, refused, rows: total });
    }
    expect(bad).toEqual([]);
  }, 180_000);

  test('racing transactions admit only the room left', async () => {
    const account = await f.newAccount();
    await seedRows(account, 'queued', 1);
    const outcomes = await race(account, 5);
    expect(count(outcomes, 'admitted')).toBe(1);
    expect(count(outcomes, LIMIT)).toBe(4);
    expect(await rows(account)).toBe(2);
  });

  test('an account on a plan with a limit of 10 commits ten', async () => {
    const plan = `ten-${randomUUID()}`;
    await seedPlan(f.admin, plan, { maxTranslationsAtOnce: 10 });
    const account = await f.newAccount(plan);
    const outcomes = await race(account, 12);
    expect(count(outcomes, 'admitted')).toBe(10);
    expect(count(outcomes, LIMIT)).toBe(2);
    expect(await rows(account)).toBe(10);
    const error = await refusal(account);
    expect(error.code).toBe(LIMIT);
    expect(error.detail).toMatchObject({ limit: 'translations_at_once', value: 10, plan });
  });

  test('a plan with a limit of 1 admits one of three racing transactions', async () => {
    const plan = `one-${randomUUID()}`;
    await seedPlan(f.admin, plan, { maxTranslationsAtOnce: 1 });
    const account = await f.newAccount(plan);
    const outcomes = await race(account, 3);
    expect(count(outcomes, 'admitted')).toBe(1);
    expect(count(outcomes, LIMIT)).toBe(2);
    expect(await rows(account)).toBe(1);
  });

  test('the limit of one account does not block another account', async () => {
    const a = await f.newAccount();
    const b = await f.newAccount();
    expect(await admitOne(a)).toBe('admitted');
    expect(await admitOne(a)).toBe('admitted');
    expect(await admitOne(a)).toBe(LIMIT);
    expect(await admitOne(b)).toBe('admitted');
    expect(await admitOne(b)).toBe('admitted');
    const a2 = await f.newAccount();
    const b2 = await f.newAccount();
    const [forA, forB] = await Promise.all([race(a2, 5), race(b2, 5)]);
    expect(count(forA, 'admitted')).toBe(2);
    expect(count(forB, 'admitted')).toBe(2);
    expect(await rows(a2)).toBe(2);
    expect(await rows(b2)).toBe(2);
  });

  test('a change of the plan limit applies to the next admission', async () => {
    const plan = `p3-${randomUUID()}`;
    await seedPlan(f.admin, plan, { maxTranslationsAtOnce: 2 });
    const account = await f.newAccount(plan);
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe(LIMIT);
    await f.admin.query('UPDATE plans SET max_translations_at_once = 3 WHERE name = $1', [plan]);
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe(LIMIT);
    expect(await rows(account)).toBe(3);
  });

  test('a rolled back admission does not use up the room', async () => {
    const account = await f.newAccount();
    const c = await f.appClient();
    for (let i = 0; i < 2; i += 1) {
      await f.admitAndInsert(c, account, { commit: false });
      await c.query('ROLLBACK');
    }
    expect(await rows(account)).toBe(0);
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe('admitted');
    expect(await admitOne(account)).toBe(LIMIT);
  });

  test('an uncommitted admission holds the next one until it commits', async () => {
    const plan = `one-${randomUUID()}`;
    await seedPlan(f.admin, plan, { maxTranslationsAtOnce: 1 });
    const account = await f.newAccount(plan);
    const c1 = await f.appClient();
    const c2 = await f.appClient();
    try {
      await f.admitAndInsert(c1, account, { commit: false });
      await c2.query('BEGIN');
      let settled = false;
      const second = outcome(require('../src').admitJob(c2, account)).then((value) => {
        settled = true;
        return value;
      });
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(settled).toBe(false);
      await c1.query('COMMIT');
      expect(await second).toBe(LIMIT);
    } finally {
      await c1.query('ROLLBACK').catch(() => undefined);
      await c2.query('ROLLBACK').catch(() => undefined);
    }
  });

  test('admitJob resolves with the limits it used and rejects for an unknown account', async () => {
    const { admitJob } = require('../src');
    const account = await f.newAccount();
    const c = await f.appClient();
    try {
      await c.query('BEGIN');
      expect(await admitJob(c, account)).toMatchObject({
        plan: 'free',
        maxPdfBytes: 26214400,
        maxTextBytes: 170000,
        maxPdfPages: 400,
        maxTranslationsAtOnce: 2,
      });
    } finally {
      await c.query('ROLLBACK');
    }
    const unknown = randomUUID();
    expect(await outcome(withClient((client) => f.admitAndInsert(client, unknown)))).not.toBe('admitted');
    expect(await rows(unknown)).toBe(0);
    await c.query('BEGIN');
    await expect(admitJob(c, unknown)).rejects.toBeInstanceOf(Error);
    await c.query('ROLLBACK');
  });
});
