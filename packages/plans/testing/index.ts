import { randomUUID } from 'node:crypto';
import type * as pg from 'pg';
import { migratedDatabase, connect, type TestDb } from '../../db/test/helpers/database';
import { insertJob, ensureAccount, type JobState } from '../../db/test/helpers/rows';
import type { Plans } from '../src';

export type PlanLimitsInput = {
  maxPdfBytes: number;
  maxTextBytes: number;
  maxPdfPages: number;
  maxTranslationsAtOnce: number;
};

export type PlansFixture = {
  db: TestDb;
  admin: pg.Client;
  plans: Plans;
  newAccount(planName?: string): Promise<string>;
  appClient(): Promise<pg.Client>;
  insertJobRow(client: pg.Client, accountId: string, state?: JobState): Promise<string>;
  moveJob(jobId: string, to: JobState): Promise<void>;
  admitAndInsert(
    client: pg.Client,
    accountId: string,
    opts?: { afterBegin?: () => Promise<void>; commit?: boolean },
  ): Promise<string>;
  stop(): Promise<void>;
};

const DEFAULTS: PlanLimitsInput = {
  maxPdfBytes: 26214400,
  maxTextBytes: 170000,
  maxPdfPages: 400,
  maxTranslationsAtOnce: 2,
};

const PATH: string[] = ['received', 'checking', 'queued', 'running', 'succeeded'];

function pkg(): any {
  return require('../src');
}

function need(name: string): (...args: any[]) => any {
  const fn = pkg()[name];
  if (typeof fn !== 'function') {
    throw new Error(`${name} is not exported by packages/plans/src/index.ts`);
  }
  return fn;
}

export async function seedPlan(
  client: pg.Client,
  name: string,
  limits: Partial<PlanLimitsInput> = {},
): Promise<void> {
  const l: PlanLimitsInput = { ...DEFAULTS, ...limits };
  await client.query(
    'INSERT INTO plans (name, max_pdf_bytes, max_text_bytes, max_pdf_pages, max_translations_at_once) VALUES ($1,$2,$3,$4,$5)',
    [name, l.maxPdfBytes, l.maxTextBytes, l.maxPdfPages, l.maxTranslationsAtOnce],
  );
}

export async function startPlansFixture(): Promise<PlansFixture> {
  const db = await migratedDatabase();
  const admin = await connect(db.adminUrl);
  const clients: pg.Client[] = [];
  const quiet = async (f: () => Promise<unknown>): Promise<void> => {
    try {
      await f();
    } catch {
      // each cleanup step ignores its own error
    }
  };
  // Created on first use, so a missing package fails only the tests that read through it.
  let plansInstance: Plans | undefined;

  const insertJobRow = async (
    client: pg.Client,
    accountId: string,
    state: JobState = 'received',
  ): Promise<string> => {
    const r: any = await insertJob(client, {
      account_id: accountId,
      state,
      ...(state === 'failed' ? { error_code: 'seeded_failure' } : {}),
    });
    return typeof r === 'string' ? r : r.id;
  };

  const transition = async (jobId: string, to: string, errorCode: string | null): Promise<void> => {
    await admin.query('SELECT transition_job($1, $2, $3)', [jobId, to, errorCode]);
  };

  return {
    db,
    admin,
    get plans(): Plans {
      plansInstance ??= need('createPlans')({ databaseUrl: db.appUrl }) as Plans;
      return plansInstance;
    },
    async newAccount(planName?: string): Promise<string> {
      const id = randomUUID();
      await ensureAccount(admin, id);
      if (planName !== undefined) {
        await admin.query('UPDATE accounts SET plan_name = $1 WHERE id = $2', [planName, id]);
      }
      return id;
    },
    async appClient(): Promise<pg.Client> {
      const c = await connect(db.appUrl);
      clients.push(c);
      return c;
    },
    insertJobRow,
    async moveJob(jobId: string, to: JobState): Promise<void> {
      const res = await admin.query('SELECT state FROM jobs WHERE id = $1', [jobId]);
      const current: string = res.rows[0].state;
      const from = PATH.indexOf(current);
      if (from < 0 || current === 'succeeded') throw new Error(`job ${jobId} is already in terminal state ${current}`);
      if (to === 'failed') return transition(jobId, 'failed', 'seeded_failure');
      if (to === 'cancelled') return transition(jobId, 'cancelled', null);
      const target = PATH.indexOf(to);
      if (target <= from) throw new Error(`cannot move job from ${current} to ${to}`);
      for (let i = from + 1; i <= target; i++) await transition(jobId, PATH[i], null);
    },
    async admitAndInsert(client, accountId, opts = {}): Promise<string> {
      await client.query('BEGIN');
      try {
        if (opts.afterBegin) await opts.afterBegin();
        await need('admitJob')(client, accountId);
        const id = await insertJobRow(client, accountId);
        if (opts.commit !== false) await client.query('COMMIT');
        return id;
      } catch (e) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw e;
      }
    },
    async stop(): Promise<void> {
      for (const c of clients) await quiet(() => c.end());
      if (plansInstance) await quiet(() => plansInstance!.close());
      await quiet(() => admin.end());
      await quiet(() => db.drop());
    },
  };
}
