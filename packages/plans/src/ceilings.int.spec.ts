import { startPlansFixture, seedPlan, type PlansFixture } from '../testing';

const hooks = [
  ['api', () => require('../../../apps/api/src/account-settings/startup')],
  ['worker', () => require('../../../apps/worker/src/plans/startup')],
] as const;

async function failure(p: Promise<unknown>) {
  try {
    await p;
    return undefined;
  } catch (error) {
    return error;
  }
}

describe('each of the two hooks throws with the plan, the limit and the ceiling named for a plan with a page limit above the page ceiling and for one with a text size above the text file ceiling, and both pass on the shipped plan', () => {
  let f: PlansFixture;

  beforeAll(async () => {
    f = await startPlansFixture();
  });

  afterAll(async () => {
    await f.stop();
  });

  test.each(hooks)('%s passes on the shipped plan', async (_name, load) => {
    const mod = load();
    expect(await failure(mod.startup({ databaseUrl: f.db.appUrl, env: {} }))).toBeUndefined();
  });

  test.each(hooks)('%s: a plan with a page limit above the page ceiling stops the start', async (_name, load) => {
    const mod = load();
    await seedPlan(f.admin, 'huge_pages', { maxPdfPages: 401 });
    try {
      const err: any = await failure(mod.startup({ databaseUrl: f.db.appUrl, env: {} }));
      expect(err).toBeDefined();
      expect(err.plan).toBe('huge_pages');
      expect(err.limit).toBe('pdf_pages');
      expect(err.value).toBe(401);
      expect(err.ceiling).toBe(400);
      const accounts = await f.admin.query("SELECT count(*)::int AS count FROM accounts WHERE plan_name = 'huge_pages'");
      expect(accounts.rows[0].count).toBe(0);
    } finally {
      await f.admin.query('DELETE FROM plans WHERE name = $1', ['huge_pages']);
    }
  });

  test.each(hooks)('%s: a plan with a text size above the text file ceiling stops the start', async (_name, load) => {
    const mod = load();
    await seedPlan(f.admin, 'huge_text', { maxTextBytes: 170001 });
    try {
      const err: any = await failure(mod.startup({ databaseUrl: f.db.appUrl, env: {} }));
      expect(err).toBeDefined();
      expect(err.plan).toBe('huge_text');
      expect(err.limit).toBe('text_bytes');
      expect(err.value).toBe(170001);
      expect(err.ceiling).toBe(170000);
    } finally {
      await f.admin.query('DELETE FROM plans WHERE name = $1', ['huge_text']);
    }
  });

  test.each(hooks)('%s: a plan exactly at both ceilings passes', async (_name, load) => {
    const mod = load();
    await seedPlan(f.admin, 'edge', { maxPdfPages: 400, maxTextBytes: 170000 });
    try {
      expect(await failure(mod.startup({ databaseUrl: f.db.appUrl, env: {} }))).toBeUndefined();
    } finally {
      await f.admin.query('DELETE FROM plans WHERE name = $1', ['edge']);
    }
  });

  test.each(hooks)('%s: the ceiling is read from the configuration, not fixed in the hook', async (_name, load) => {
    const mod = load();
    const pageError: any = await failure(mod.startup({ databaseUrl: f.db.appUrl, env: { PAGE_CEILING: '399' } }));
    expect(pageError.plan).toBe('free');
    expect(pageError.limit).toBe('pdf_pages');
    expect(pageError.value).toBe(400);
    expect(pageError.ceiling).toBe(399);

    const textError: any = await failure(mod.startup({ databaseUrl: f.db.appUrl, env: { TEXT_FILE_CEILING_BYTES: '169999' } }));
    expect(textError.plan).toBe('free');
    expect(textError.limit).toBe('text_bytes');
    expect(textError.value).toBe(170000);
    expect(textError.ceiling).toBe(169999);

    await seedPlan(f.admin, 'wide_pages', { maxPdfPages: 450 });
    try {
      expect(await failure(mod.startup({ databaseUrl: f.db.appUrl, env: { PAGE_CEILING: '500' } }))).toBeUndefined();
    } finally {
      await f.admin.query('DELETE FROM plans WHERE name = $1', ['wide_pages']);
    }
  });

  test.each(hooks)('%s: a size limit of the pdf is not a text limit', async (_name, load) => {
    const mod = load();
    await seedPlan(f.admin, 'big_pdf', { maxPdfBytes: 99999999999 });
    try {
      expect(await failure(mod.startup({ databaseUrl: f.db.appUrl, env: {} }))).toBeUndefined();
    } finally {
      await f.admin.query('DELETE FROM plans WHERE name = $1', ['big_pdf']);
    }
  });

  test.each(hooks)('%s: the failure is a PlanCeilingError', async (_name, load) => {
    const mod = load();
    await seedPlan(f.admin, 'huge_pages', { maxPdfPages: 401 });
    try {
      const err = await failure(mod.startup({ databaseUrl: f.db.appUrl, env: {} }));
      const { PlanCeilingError } = require('../src');
      expect(err instanceof PlanCeilingError).toBe(true);
      expect(err instanceof Error).toBe(true);
    } finally {
      await f.admin.query('DELETE FROM plans WHERE name = $1', ['huge_pages']);
    }
  });
});
