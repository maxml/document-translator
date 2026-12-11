import { createDbClient } from '../../db/src';
import {
  ledger,
  ledgerRows,
  newJob,
  reserveCall,
  settleCall,
  setupLedgerEnv,
  teardownLedgerEnv,
} from '../test/ledger-helpers';

const HOUR = 3600000;
let env: any;
let seededJob: string;

async function step(
  jobId: string,
  subjectId: string,
  stage: string,
  attempt: number,
  estimate: number,
  settle?: Record<string, unknown>,
  turnIndex = 0,
): Promise<void> {
  await reserveCall(env, { jobId, subjectId, stage, turnIndex, estimatedCostMicros: estimate, capMicros: 100000000 });
  if (settle) {
    await settleCall(env, { jobId, subjectId, stage, turnIndex, attempt, ...settle });
  }
}

async function seed(jobId: string, full: boolean): Promise<void> {
  await step(jobId, 'E1', 'engine', 1, 7, { status: 'error', errorCode: 'timeout' });
  await step(jobId, 'E1', 'engine', 2, 7, {
    status: 'success',
    model: 'm-a',
    tokensIn: 500000,
    tokensOut: 0,
  });
  await step(jobId, 'E2', 'engine', 1, 30);
  if (!full) return;
  await step(jobId, 'E3', 'engine', 1, 5);
  await step(jobId, 'E3', 'engine', 2, 5, {
    status: 'success',
    model: 'm-a',
    tokensIn: 1,
    tokensOut: 1,
  });
  await step(jobId, 'I1', 'improve', 1, 9, {
    status: 'success',
    model: 'm-b',
    tokensIn: 100,
    tokensOut: 50,
  }, 0);
  await step(jobId, 'I1', 'improve', 1, 9, {
    status: 'success',
    model: 'm-a',
    tokensIn: 2,
    tokensOut: 0,
  }, 1);
}

async function withFresh<T>(fn: (client: any) => Promise<T>): Promise<T> {
  const client: any = createDbClient({ url: env.db.appUrl, poolSize: 5 });
  try {
    return await fn(client);
  } finally {
    await client.$disconnect();
  }
}

async function times(jobId: string): Promise<number[]> {
  const rows: any[] = await ledgerRows(env, jobId);
  return rows.map((r) => new Date(r.created_at ?? r.createdAt).getTime());
}

const ENGINE = {
  stage: 'engine', logicalCalls: 3, attempts: 5, tokensIn: 500001, tokensOut: 1,
  costMicros: 1000008, unknownCostAttempts: 0, possiblyPaidAttempts: 2, possiblyPaidMicros: 35,
};
const IMPROVE = {
  stage: 'improve', logicalCalls: 2, attempts: 2, tokensIn: 102, tokensOut: 50,
  costMicros: 4, unknownCostAttempts: 1, possiblyPaidAttempts: 0, possiblyPaidMicros: 0,
};
const TOTAL = {
  logicalCalls: 5, attempts: 7, tokensIn: 500103, tokensOut: 51,
  costMicros: 1000012, unknownCostAttempts: 1, possiblyPaidAttempts: 2, possiblyPaidMicros: 35,
};

describe('ledger reader', () => {
  beforeAll(async () => {
    env = await setupLedgerEnv();
    seededJob = await newJob(env);
    await seed(seededJob, true);
  });

  afterAll(async () => {
    await teardownLedgerEnv(env);
  });

  it('totals and the outcome-unknown list equal the seeded rows after a restart', async () => {
    const report: any = await withFresh((c) => ledger().readJobLedger(c, seededJob));
    expect(report.stages).toHaveLength(2);
    expect(report.stages.find((s: any) => s.stage === 'engine')).toMatchObject(ENGINE);
    expect(report.stages.find((s: any) => s.stage === 'improve')).toMatchObject(IMPROVE);
    expect(report.total).toMatchObject(TOTAL);

    const now = new Date(Math.max(...(await times(seededJob))) + 2 * HOUR);
    const list: any[] = await withFresh((c) =>
      ledger().listOutcomeUnknown(c, seededJob, { windowMs: HOUR, now }),
    );
    expect(list).toHaveLength(2);
    const sorted = [...list].sort((a, b) => (a.subjectId < b.subjectId ? -1 : 1));
    expect(sorted.map((e) => e.subjectId)).toEqual(['E2', 'E3']);
    for (const e of sorted) {
      expect(e).toMatchObject({ stage: 'engine', attempt: 1, turnIndex: 0 });
      expect(Number.isNaN(new Date(e.reservedAt).getTime())).toBe(false);
    }

    const again: any = await withFresh((c) => ledger().readJobLedger(c, seededJob));
    expect(again.total).toEqual(report.total);
  });

  it('the window decides what is listed', async () => {
    const ts = await times(seededJob);
    const list = (now: Date): Promise<any[]> =>
      withFresh((c) => ledger().listOutcomeUnknown(c, seededJob, { windowMs: HOUR, now }));
    expect(await withFresh((c) =>
      ledger().listOutcomeUnknown(c, seededJob, { windowMs: HOUR, now: new Date(Date.now()) }),
    )).toHaveLength(0);
    expect(await list(new Date(Math.min(...ts) + HOUR - 1000))).toHaveLength(0);
    expect(await list(new Date(Math.max(...ts) + HOUR + 1000))).toHaveLength(2);
  });

  it('an abandoned attempt is possibly paid and an error settlement with no cost is zero', async () => {
    const jobId = await newJob(env);
    await seed(jobId, false);
    const report: any = await withFresh((c) => ledger().readJobLedger(c, jobId));
    expect(report.total).toMatchObject({
      possiblyPaidAttempts: 1,
      possiblyPaidMicros: 30,
      costMicros: 1000000,
      unknownCostAttempts: 0,
    });
  });

  it('a job with no calls reads as empty, and jobs do not mix', async () => {
    const empty = await newJob(env);
    const emptyReport: any = await withFresh((c) => ledger().readJobLedger(c, empty));
    expect(emptyReport.stages).toEqual([]);
    expect(emptyReport.total).toMatchObject({
      logicalCalls: 0, attempts: 0, tokensIn: 0, tokensOut: 0, costMicros: 0,
      unknownCostAttempts: 0, possiblyPaidAttempts: 0, possiblyPaidMicros: 0,
    });

    const single = await newJob(env);
    await step(single, 'X', 'detect', 1, 1, { status: 'success', model: 'm-a', tokensIn: 3, tokensOut: 0 });
    const singleReport: any = await withFresh((c) => ledger().readJobLedger(c, single));
    expect(singleReport.total).toMatchObject({ attempts: 1, costMicros: 6 });

    const seededReport: any = await withFresh((c) => ledger().readJobLedger(c, seededJob));
    expect(seededReport.total.attempts).toBe(7);
  });
});
