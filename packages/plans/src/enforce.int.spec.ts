import { randomUUID } from 'node:crypto';
import { startPlansFixture, seedPlan, type PlansFixture } from '../testing';

describe('an account moved to a second plan with a smaller size limit reads the smaller limit at once while an account on the free plan reads the old one, and a job whose limits were stored before its plan was lowered reads the limits it was accepted under', () => {
  let f: PlansFixture;

  beforeAll(async () => {
    f = await startPlansFixture();
  });

  afterAll(async () => {
    await f.stop();
  });

  async function rejects(p: Promise<unknown>): Promise<boolean> {
    try {
      await p;
      return false;
    } catch {
      return true;
    }
  }

  async function accept(accountId: string, mutate?: () => Promise<void>): Promise<string> {
    const c = await f.appClient();
    try {
      await c.query('BEGIN');
      const jobId = await f.insertJobRow(c, accountId);
      await require('../src').storeLimits(c, jobId, await f.plans.limitsFor(accountId));
      if (mutate) await mutate();
      await c.query('COMMIT');
      return jobId;
    } catch (error) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  test('limitsFor reads the shipped free limits as numbers', async () => {
    const account = await f.newAccount();
    const limits = await f.plans.limitsFor(account);
    expect(limits).toMatchObject({
      plan: 'free',
      maxPdfBytes: 26214400,
      maxTextBytes: 170000,
      maxPdfPages: 400,
      maxTranslationsAtOnce: 2,
    });
    for (const key of ['maxPdfBytes', 'maxTextBytes', 'maxPdfPages', 'maxTranslationsAtOnce'] as const) {
      expect(typeof limits[key]).toBe('number');
    }
  });

  test.each([
    ['max_pdf_bytes', 'maxPdfBytes', 1000],
    ['max_text_bytes', 'maxTextBytes', 2000],
    ['max_pdf_pages', 'maxPdfPages', 33],
    ['max_translations_at_once', 'maxTranslationsAtOnce', 7],
  ] as const)(
    'a change of %s in the plans row is read by the next limitsFor call with no restart',
    async (column, property, value) => {
      const name = `p_${randomUUID()}`;
      await seedPlan(f.admin, name);
      const account = await f.newAccount(name);
      const before = await f.plans.limitsFor(account);
      expect(before).toMatchObject({
        plan: name, maxPdfBytes: 26214400, maxTextBytes: 170000, maxPdfPages: 400, maxTranslationsAtOnce: 2,
      });
      await f.admin.query(
        `UPDATE plans SET ${column} = $2 WHERE name = $1`,
        [name, value],
      );
      const after = await f.plans.limitsFor(account);
      expect(after[property]).toBe(value);
      expect(after).toMatchObject({
        plan: name,
        maxPdfBytes: property === 'maxPdfBytes' ? value : 26214400,
        maxTextBytes: property === 'maxTextBytes' ? value : 170000,
        maxPdfPages: property === 'maxPdfPages' ? value : 400,
        maxTranslationsAtOnce: property === 'maxTranslationsAtOnce' ? value : 2,
      });
    },
  );

  test('an account moved to a second plan reads its limits while an account on free reads the old ones', async () => {
    const name2 = `p_${randomUUID()}`;
    await seedPlan(f.admin, name2, {
      maxPdfBytes: 1048576, maxTextBytes: 50000, maxPdfPages: 10, maxTranslationsAtOnce: 1,
    });
    const a = await f.newAccount();
    const b = await f.newAccount();
    for (const account of [a, b]) {
      expect(await f.plans.limitsFor(account)).toMatchObject({
        plan: 'free', maxPdfBytes: 26214400, maxTextBytes: 170000, maxPdfPages: 400, maxTranslationsAtOnce: 2,
      });
    }
    await f.admin.query('UPDATE accounts SET plan_name = $2 WHERE id = $1', [b, name2]);
    expect(await f.plans.limitsFor(b)).toMatchObject({
      plan: name2, maxPdfBytes: 1048576, maxTextBytes: 50000, maxPdfPages: 10, maxTranslationsAtOnce: 1,
    });
    expect(await f.plans.limitsFor(a)).toMatchObject({
      plan: 'free', maxPdfBytes: 26214400, maxTextBytes: 170000, maxPdfPages: 400, maxTranslationsAtOnce: 2,
    });
    await f.admin.query('UPDATE accounts SET plan_name = $2 WHERE id = $1', [b, 'free']);
    expect(await f.plans.limitsFor(b)).toMatchObject({
      plan: 'free', maxPdfBytes: 26214400, maxTextBytes: 170000, maxPdfPages: 400, maxTranslationsAtOnce: 2,
    });
  });

  test('limitsFor rejects for an unknown account and for a malformed id', async () => {
    expect(await rejects(f.plans.limitsFor(randomUUID()))).toBe(true);
    expect(await rejects(f.plans.limitsFor('not-a-uuid'))).toBe(true);
    expect(await rejects(f.plans.limitsFor(''))).toBe(true);
    expect(await rejects(f.plans.limitsFor(undefined as any))).toBe(true);
  });

  test('limitsOfJob returns the limits a job was accepted under after the plan was lowered', async () => {
    const name3 = `p_${randomUUID()}`;
    await seedPlan(f.admin, name3, { maxPdfPages: 400 });
    const account = await f.newAccount(name3);
    const jobId = await accept(account);
    const stored = await f.plans.limitsOfJob(jobId);
    expect(stored).toMatchObject({
      maxPdfBytes: 26214400, maxTextBytes: 170000, maxPdfPages: 400, maxTranslationsAtOnce: 2,
    });
    for (const key of ['maxPdfBytes', 'maxTextBytes', 'maxPdfPages', 'maxTranslationsAtOnce'] as const) {
      expect(typeof stored[key]).toBe('number');
    }
    await f.admin.query('UPDATE plans SET max_pdf_pages = 100, max_pdf_bytes = 5000 WHERE name = $1', [name3]);
    expect(await f.plans.limitsFor(account)).toMatchObject({ maxPdfPages: 100, maxPdfBytes: 5000 });
    expect(await f.plans.limitsOfJob(jobId)).toMatchObject({ maxPdfPages: 400, maxPdfBytes: 26214400 });
    const secondJobId = await accept(account);
    expect(await f.plans.limitsOfJob(secondJobId)).toMatchObject({ maxPdfPages: 100, maxPdfBytes: 5000 });
    expect(await f.plans.limitsOfJob(jobId)).toMatchObject({ maxPdfPages: 400, maxPdfBytes: 26214400 });
  });

  test('moving the account to another plan does not change a job already accepted', async () => {
    const account = await f.newAccount();
    const jobId = await accept(account);
    const name = `p_${randomUUID()}`;
    await seedPlan(f.admin, name, { maxPdfPages: 10 });
    await f.admin.query('UPDATE accounts SET plan_name = $2 WHERE id = $1', [account, name]);
    expect(await f.plans.limitsOfJob(jobId)).toMatchObject({ maxPdfPages: 400 });
    expect(await f.plans.limitsFor(account)).toMatchObject({ plan: name, maxPdfPages: 10 });
  });

  test('limitsOfJob rejects for a job with no stored limits and for an unknown job', async () => {
    const account = await f.newAccount();
    const jobId = await f.insertJobRow(f.admin, account);
    expect(await rejects(f.plans.limitsOfJob(jobId))).toBe(true);
    expect(await rejects(f.plans.limitsOfJob(randomUUID()))).toBe(true);
    expect(await rejects(f.plans.limitsOfJob('not-a-uuid'))).toBe(true);
  });

  test('storeLimits writes in the caller transaction', async () => {
    const account = await f.newAccount();
    const limits = { maxPdfBytes: 123456, maxTextBytes: 45678, maxPdfPages: 123, maxTranslationsAtOnce: 4 };
    const c = await f.appClient();
    await c.query('BEGIN');
    const rolledBackJobId = await f.insertJobRow(c, account);
    await require('../src').storeLimits(c, rolledBackJobId, limits);
    await c.query('ROLLBACK');
    const rolledBackCount = await f.admin.query(
      'SELECT count(*)::int AS n FROM job_limits WHERE job_id = $1',
      [rolledBackJobId],
    );
    expect(rolledBackCount.rows[0].n).toBe(0);
    expect(await rejects(f.plans.limitsOfJob(rolledBackJobId))).toBe(true);
    await c.query('BEGIN');
    const jobId = await f.insertJobRow(c, account);
    await require('../src').storeLimits(c, jobId, limits);
    await c.query('COMMIT');
    const committedCount = await f.admin.query(
      'SELECT count(*)::int AS n FROM job_limits WHERE job_id = $1',
      [jobId],
    );
    expect(committedCount.rows[0].n).toBe(1);
    const result = await f.admin.query(
      'SELECT max_pdf_bytes, max_text_bytes, max_pdf_pages, max_translations_at_once FROM job_limits WHERE job_id = $1',
      [jobId],
    );
    expect(result.rows).toHaveLength(1);
    expect({
      maxPdfBytes: Number(result.rows[0].max_pdf_bytes),
      maxTextBytes: Number(result.rows[0].max_text_bytes),
      maxPdfPages: Number(result.rows[0].max_pdf_pages),
      maxTranslationsAtOnce: Number(result.rows[0].max_translations_at_once),
    }).toEqual(limits);
  });

  test('the limits of a job are written once and cannot be changed by the application role', async () => {
    const account = await f.newAccount();
    const jobId = await accept(account);
    const c = await f.appClient();
    const codeOf = async (p: Promise<unknown>): Promise<string | undefined> => {
      try {
        await p;
        return undefined;
      } catch (error) {
        return (error as { code?: string }).code;
      }
    };
    await c.query('BEGIN');
    const duplicateCode = await codeOf(
      require('../src').storeLimits(c, jobId, {
        maxPdfBytes: 1, maxTextBytes: 1, maxPdfPages: 1, maxTranslationsAtOnce: 1,
      }),
    );
    await c.query('ROLLBACK');
    expect(duplicateCode).toBe('23505');
    expect(await codeOf(c.query('UPDATE job_limits SET max_pdf_pages = 1 WHERE job_id = $1', [jobId]))).toBe('42501');
    expect(await codeOf(c.query('DELETE FROM job_limits WHERE job_id = $1', [jobId]))).toBe('42501');
    expect(await f.plans.limitsOfJob(jobId)).toMatchObject({
      maxPdfBytes: 26214400, maxTextBytes: 170000, maxPdfPages: 400, maxTranslationsAtOnce: 2,
    });
  });

  test('allPlans lists every plan row with its limits', async () => {
    const name2 = `p_${randomUUID()}`;
    await seedPlan(f.admin, name2, {
      maxPdfBytes: 1048576, maxTextBytes: 50000, maxPdfPages: 10, maxTranslationsAtOnce: 1,
    });
    const plans = await f.plans.allPlans();
    expect(plans.find((plan) => plan.name === 'free')).toMatchObject({
      maxPdfBytes: 26214400, maxTextBytes: 170000, maxPdfPages: 400, maxTranslationsAtOnce: 2,
    });
    expect(plans.find((plan) => plan.name === name2)).toMatchObject({
      maxPdfBytes: 1048576, maxTextBytes: 50000, maxPdfPages: 10, maxTranslationsAtOnce: 1,
    });
  });
});
