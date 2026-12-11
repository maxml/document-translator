import { randomUUID } from 'node:crypto';
import {
  setupLedgerEnv,
  teardownLedgerEnv,
  ledger,
  newJob,
  reserveCall,
  settleCall,
  ledgerRows,
} from '../test/ledger-helpers';

type Env = Awaited<ReturnType<typeof setupLedgerEnv>>;

describe('ledger settle', () => {
  let env: Env;
  beforeAll(async () => {
    env = await setupLedgerEnv();
  });
  afterAll(async () => {
    await teardownLedgerEnv(env);
  });

  const key = (jobId: string, subjectId: string, attempt = 1) => ({
    jobId,
    subjectId,
    stage: 'improve',
    attempt,
  });
  const reserve = (jobId: string, subjectId: string, estimatedCostMicros = 100, attempt = 1) =>
    reserveCall(env, { ...key(jobId, subjectId, attempt), estimatedCostMicros });
  const settleOk = (jobId: string, subjectId: string, usage: Record<string, unknown>, attempt = 1) =>
    settleCall(env, { ...key(jobId, subjectId, attempt), status: 'success', ...usage });
  const readLedger = (jobId: string): Promise<any> =>
    (ledger() as any).readJobLedger(env.app, jobId);
  const settledOf = (rows: any[], subjectId: string): any =>
    rows.find((r) => r.subject_id === subjectId && r.event === 'settled');

  it('a settled call stores its status, token counts and cost', async () => {
    const jobId = await newJob(env);
    const subjectId = randomUUID();
    await reserve(jobId, subjectId);
    await settleOk(jobId, subjectId, { model: 'm-a', tokensIn: 500000, tokensOut: 250000 });
    const settled = settledOf(await ledgerRows(env, jobId), subjectId);
    expect(settled).toMatchObject({
      status: 'success',
      tokens_in: 500000,
      tokens_out: 250000,
      cost_micros: 2500000,
      model: 'm-a',
      error_code: null,
    });
  });

  it('an unknown price stays unknown in the totals', async () => {
    const jobId = await newJob(env);
    const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
    for (const s of [a, b, c]) await reserve(jobId, s);
    await settleOk(jobId, a, { model: 'm-b', tokensIn: 1000, tokensOut: 2000 });
    await settleOk(jobId, b, { model: 'm-a', tokensIn: 500000, tokensOut: 250000 });
    await settleOk(jobId, c, { tokensIn: 7 });
    const rows = await ledgerRows(env, jobId);
    expect(settledOf(rows, a).cost_micros).toBeNull();
    expect(settledOf(rows, b).cost_micros).toBe(2500000);
    expect(settledOf(rows, c).cost_micros).toBeNull();
    const led = await readLedger(jobId);
    const stage = led.stages.find((s: any) => s.stage === 'improve');
    expect(stage).toBeDefined();
    for (const entry of [stage, led.total]) {
      expect(entry).toMatchObject({
        unknownCostAttempts: 2,
        costMicros: 2500000,
        attempts: 3,
        tokensIn: 501007,
        tokensOut: 252000,
      });
    }
  });

  it('an error settlement with no usage costs zero and is not unknown', async () => {
    const jobId = await newJob(env);
    const subjectId = randomUUID();
    await reserve(jobId, subjectId);
    await settleCall(env, { ...key(jobId, subjectId), status: 'error', errorCode: 'timeout' });
    const settled = settledOf(await ledgerRows(env, jobId), subjectId);
    expect(settled).toMatchObject({
      status: 'error',
      error_code: 'timeout',
      cost_micros: 0,
      tokens_in: 0,
      tokens_out: 0,
    });
    const led = await readLedger(jobId);
    expect(led.total.unknownCostAttempts).toBe(0);
    expect(led.total.costMicros).toBe(0);
  });

  it('settle appends one row and leaves the reserved row unchanged', async () => {
    const jobId = await newJob(env);
    const subjectId = randomUUID();
    await reserve(jobId, subjectId);
    const before = await ledgerRows(env, jobId);
    expect(before).toHaveLength(1);
    await settleOk(jobId, subjectId, { model: 'm-a', tokensIn: 10, tokensOut: 20 });
    const after = await ledgerRows(env, jobId);
    expect(after).toHaveLength(2);
    expect(after.find((r: any) => r.event === 'reserved')).toEqual(before[0]);
    expect(settledOf(after, subjectId)).toMatchObject({
      event: 'settled',
      job_id: before[0].job_id,
      subject_id: before[0].subject_id,
      stage: before[0].stage,
      attempt: before[0].attempt,
    });
  });

  it('settling an attempt that was never reserved is refused and writes nothing', async () => {
    const jobId = await newJob(env);
    const [a, b] = [randomUUID(), randomUUID()];
    await expect(settleOk(jobId, a, { model: 'm-a', tokensIn: 1, tokensOut: 1 })).rejects.toBeTruthy();
    expect(await ledgerRows(env, jobId)).toHaveLength(0);
    await reserve(jobId, a);
    const snapshot = await ledgerRows(env, jobId);
    expect(snapshot).toHaveLength(1);
    await expect(settleOk(jobId, b, { model: 'm-a', tokensIn: 1, tokensOut: 1 })).rejects.toBeTruthy();
    await expect(settleOk(jobId, a, { model: 'm-a', tokensIn: 1, tokensOut: 1 }, 2)).rejects.toBeTruthy();
    expect(await ledgerRows(env, jobId)).toEqual(snapshot);
  });

  it('the estimate of a reservation is stored as given', async () => {
    const jobId = await newJob(env);
    const subjectId = randomUUID();
    await reserve(jobId, subjectId, 1234);
    const rows = await ledgerRows(env, jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event: 'reserved',
      estimated_cost_micros: 1234,
      status: null,
      cost_micros: null,
    });
  });
});
