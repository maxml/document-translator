import { startPlansFixture, type PlansFixture } from '../testing';

// Review round 1 of DT-078: failing tests written by the reviewer before any fix.
let f: PlansFixture;

beforeAll(async () => {
  f = await startPlansFixture();
}, 120_000);

afterAll(async () => {
  await f?.stop();
}, 60_000);

function pkg(): any {
  return require('./index');
}

async function committed(accountId: string): Promise<number> {
  const r = await f.admin.query('SELECT count(*)::int AS n FROM jobs WHERE account_id = $1', [accountId]);
  return r.rows[0].n;
}

// F1. admitJob is the choke point of the concurrency limit; its guarantee must not depend on the isolation
// level the caller chose for the transaction that creates the job.
describe('review r1: five racing admissions of one account commit at most the plan limit at every isolation level', () => {
  test.each(['REPEATABLE READ', 'SERIALIZABLE'])('at %s at most two of five commit', async (level) => {
    const account = await f.newAccount();
    const clients = await Promise.all(Array.from({ length: 5 }, () => f.appClient()));
    let begun = 0;
    let release: () => void = () => undefined;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    const timer = setTimeout(() => release(), 15_000);
    const one = async (c: Awaited<ReturnType<PlansFixture['appClient']>>): Promise<string> => {
      await c.query(`BEGIN ISOLATION LEVEL ${level}`);
      try {
        // A transaction that has read anything before admission (as an intake function does) holds its snapshot.
        await c.query('SELECT 1 FROM plans LIMIT 1');
        begun += 1;
        if (begun === 5) release();
        await barrier;
        await pkg().admitJob(c, account);
        await f.insertJobRow(c, account);
        await c.query('COMMIT');
        return 'committed';
      } catch (error) {
        await c.query('ROLLBACK').catch(() => undefined);
        return String((error as { code?: unknown }).code ?? 'error');
      }
    };
    try {
      await Promise.all(clients.map(one));
    } finally {
      clearTimeout(timer);
      await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
    }
    expect(await committed(account)).toBeLessThanOrEqual(2);
  }, 60_000);
});

// F2. The stored limits of a job are the durable record every later check reads (limitsOfJob); a row with a
// limit of zero or below must not be constructible, as for the plan rows it is copied from.
describe('review r1: storeLimits refuses limits that no plan may hold', () => {
  test.each([
    ['maxPdfBytes', 0],
    ['maxTextBytes', -1],
    ['maxPdfPages', 0],
    ['maxTranslationsAtOnce', 0],
  ])('%s = %d is refused and no row is stored', async (field, value) => {
    const account = await f.newAccount();
    const c = await f.appClient();
    const jobId = await f.insertJobRow(c, account);
    const limits = { maxPdfBytes: 26214400, maxTextBytes: 170000, maxPdfPages: 400, maxTranslationsAtOnce: 2, [field]: value };
    await c.query('BEGIN');
    let error: unknown;
    try {
      await pkg().storeLimits(c, jobId, limits);
      await c.query('COMMIT');
    } catch (e) {
      error = e;
      await c.query('ROLLBACK').catch(() => undefined);
    }
    expect(error).toBeDefined();
    const r = await f.admin.query('SELECT count(*)::int AS n FROM job_limits WHERE job_id = $1', [jobId]);
    expect(r.rows[0].n).toBe(0);
  });
});
