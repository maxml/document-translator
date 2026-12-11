import type { Client } from 'pg';
import { connect, migratedDatabase } from '../../db/test/helpers/database';
import type { TestDb } from '../../db/test/helpers/database';
import { insertJob } from '../../db/test/helpers/rows';
import { createDbClient } from '../../db/src';

export interface Env {
  db: TestDb;
  app: any;
  admin: Client;
}

// The production API is loaded lazily: a missing package fails only the calling test.
export function ledger(): any {
  return require('../src');
}

export function testingEntry(): any {
  return require('../src/testing');
}

let stagesDeclared = false;

export function declareStages(): void {
  if (stagesDeclared) return;
  const { defineStage } = ledger();
  stagesDeclared = true;
  defineStage({ name: 'engine', onUnknownOutcome: 'resend' });
  for (const name of ['detect', 'improve', 'chat']) {
    defineStage({ name, onUnknownOutcome: 'outcome-unknown' });
  }
}

export async function setupLedgerEnv(): Promise<Env> {
  const db = await migratedDatabase();
  let app: any;
  let admin: Client | undefined;
  try {
    app = createDbClient({ url: db.appUrl, poolSize: 40 });
    admin = await connect(db.migratorUrl);
    declareStages();
    return { db, app, admin };
  } catch (e) {
    await admin?.end().catch(() => undefined);
    await app?.$disconnect().catch(() => undefined);
    await db.drop().catch(() => undefined);
    throw e;
  }
}

export async function teardownLedgerEnv(env: Env): Promise<void> {
  if (!env) return; // setup failed: nothing to tear down, and the setup error is the one to report
  let failed = false;
  let first: unknown;
  const step = async (fn: () => Promise<unknown>): Promise<void> => {
    try {
      await fn();
    } catch (e) {
      if (!failed) {
        failed = true;
        first = e;
      }
    }
  };
  await step(() => env.app.$disconnect());
  await step(() => env.admin.end());
  await step(() => env.db.drop());
  if (failed) throw first;
}

export async function newJob(env: Env): Promise<string> {
  return insertJob(env.admin);
}

export function inFenced<T>(env: Env, fn: (f: any) => Promise<T>): Promise<T> {
  return env.app.$transaction((tx: any) => fn(testingEntry().makeFencedTx(tx)), {
    timeout: 30000,
    maxWait: 30000,
  });
}

export interface CallInput {
  jobId: string;
  subjectId: string;
  stage: string;
  turnIndex?: number;
  estimatedCostMicros?: number;
  capMicros?: number;
  text?: string;
  [key: string]: unknown;
}

export function reserveCall(env: Env, input: CallInput): Promise<{ attempt: number }> {
  const filled = {
    ...input,
    turnIndex: input.turnIndex ?? 0,
    estimatedCostMicros: input.estimatedCostMicros ?? 10,
    capMicros: input.capMicros ?? 1000000,
  };
  return inFenced(env, (f) => ledger().reserve(f, filled));
}

export const PRICES = {
  'm-a': { inputMicrosPerMillion: 2000000, outputMicrosPerMillion: 6000000 },
};

export function settleCall(env: Env, input: CallInput, prices: any = PRICES): Promise<void> {
  const filled = { ...input, turnIndex: input.turnIndex ?? 0 };
  return inFenced(env, (f) => ledger().settle(f, filled, { prices }));
}

const NUMERIC_COLUMNS = ['estimated_cost_micros', 'tokens_in', 'tokens_out', 'cost_micros'];

export async function ledgerRows(env: Env, jobId: string): Promise<Array<Record<string, any>>> {
  const res = await env.admin.query(
    'SELECT * FROM ledger_events WHERE job_id = $1 ORDER BY created_at, attempt, event',
    [jobId],
  );
  return res.rows.map((row: Record<string, any>) => {
    const out = { ...row };
    for (const col of NUMERIC_COLUMNS) if (out[col] != null) out[col] = Number(out[col]);
    return out;
  });
}

export function errCode(e: unknown): string | undefined {
  if (typeof e !== 'object' || e === null) return undefined;
  const code = (e as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

export function connectApp(env: Env): Promise<Client> {
  return connect(env.db.appUrl);
}

export function race<T>(n: number, fn: (i: number) => Promise<T>): Promise<PromiseSettledResult<T>[]> {
  return Promise.allSettled(Array.from({ length: n }, (_, i) => fn(i)));
}
