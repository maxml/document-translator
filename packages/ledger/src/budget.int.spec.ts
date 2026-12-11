import {
  errCode, ledgerRows, newJob, race, reserveCall, setupLedgerEnv, settleCall, teardownLedgerEnv,
} from '../test/ledger-helpers';

const STAGE = 'improve';
const CAP = 100;

function committed(rows: any[]): number {
  const keys = new Set(rows.map((r) => `${r.subject_id}|${r.stage}|${r.attempt}`));
  let total = 0;
  for (const key of keys) {
    const group = rows.filter((r) => `${r.subject_id}|${r.stage}|${r.attempt}` === key);
    const settled = group.find((r) => r.event !== 'reserved' && r.cost_micros !== null);
    const reserved = group.find((r) => r.event === 'reserved');
    total += settled ? settled.cost_micros : reserved.estimated_cost_micros;
  }
  return total;
}

const outcome = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => errCode(e));
const countBy = (results: PromiseSettledResult<unknown>[], status: string) =>
  results.filter((r) => r.status === status).length;
const allBudget = (results: PromiseSettledResult<unknown>[]) =>
  results.every((r) => r.status !== 'rejected' || errCode(r.reason) === 'budget_exceeded');

describe('ledger budget (integration)', () => {
  let env: Awaited<ReturnType<typeof setupLedgerEnv>>;
  beforeAll(async () => { env = await setupLedgerEnv(); });
  afterAll(async () => { await teardownLedgerEnv(env); });

  const reserve = (jobId: string, subjectId: string, estimatedCostMicros: number, capMicros = CAP) =>
    reserveCall(env, { jobId, subjectId, stage: STAGE, estimatedCostMicros, capMicros });

  it('thirty concurrent reservations never pass the cap', async () => {
    for (let round = 0; round < 5; round++) {
      const jobId = await newJob(env);
      const results = await race(30, (i: number) => reserve(jobId, `u-${i}`, 10));
      expect(countBy(results, 'fulfilled')).toBe(10);
      expect(countBy(results, 'rejected')).toBe(20);
      expect(allBudget(results)).toBe(true);
      const rows = await ledgerRows(env, jobId);
      expect(rows).toHaveLength(10);
      expect(rows.every((r: any) => r.event === 'reserved')).toBe(true);
      expect(committed(rows)).toBe(CAP);
    }
  });

  it('the cap of one job does not limit another job', async () => {
    const jobA = await newJob(env);
    const jobB = await newJob(env);
    const results = await race(60, (i: number) => reserve(i < 30 ? jobA : jobB, `u-${i}`, 10));
    expect(countBy(results.slice(0, 30), 'fulfilled')).toBe(10);
    expect(countBy(results.slice(30), 'fulfilled')).toBe(10);
    expect(allBudget(results)).toBe(true);
    expect(await ledgerRows(env, jobA)).toHaveLength(10);
    expect(await ledgerRows(env, jobB)).toHaveLength(10);
  });

  it('the cap is inclusive and refuses the first cent beyond it', async () => {
    const jobId = await newJob(env);
    await reserve(jobId, 'u-0', 60);
    await reserve(jobId, 'u-1', 40);
    expect(await outcome(reserve(jobId, 'u-2', 1))).toBe('budget_exceeded');
    expect(await ledgerRows(env, jobId)).toHaveLength(2);
  });

  it('a refused reservation writes no row and uses no attempt number', async () => {
    const jobId = await newJob(env);
    expect((await reserve(jobId, 'A', 10, 10)).attempt).toBe(1);
    const before = await ledgerRows(env, jobId);
    expect(before.length).toBeGreaterThan(0);
    expect(await outcome(reserve(jobId, 'A', 10, 10))).toBe('budget_exceeded');
    expect(await ledgerRows(env, jobId)).toEqual(before);
    expect((await reserve(jobId, 'A', 10, 1000)).attempt).toBe(2);
  });

  it('a settled known cost replaces the estimate and an unknown price keeps it', async () => {
    const settle = (jobId: string, model: string) =>
      settleCall(env, { jobId, subjectId: 'A', stage: STAGE, attempt: 1, status: 'success', model, tokensIn: 5, tokensOut: 0 });
    const job1 = await newJob(env);
    await reserve(job1, 'A', 60);
    await settle(job1, 'm-a');
    await reserve(job1, 'B', 90);
    expect(await outcome(reserve(job1, 'C', 1))).toBe('budget_exceeded');
    expect(committed(await ledgerRows(env, job1))).toBe(100);
    const job2 = await newJob(env);
    await reserve(job2, 'A', 60);
    await settle(job2, 'm-b');
    expect(await outcome(reserve(job2, 'B', 41))).toBe('budget_exceeded');
    await reserve(job2, 'B', 40);
    expect(committed(await ledgerRows(env, job2))).toBe(100);
  });

  it('an abandoned reservation keeps holding the budget', async () => {
    const jobId = await newJob(env);
    await reserve(jobId, 'A', 100);
    expect(await outcome(reserve(jobId, 'B', 1))).toBe('budget_exceeded');
  });

  it('reservations racing with settlements keep the total under the cap', async () => {
    for (let round = 0; round < 3; round++) {
      const jobId = await newJob(env);
      for (let i = 0; i < 5; i++) await reserve(jobId, `u-${i}`, 20);
      const results = await race(25, (i: number) =>
        i < 5
          ? settleCall(env, { jobId, subjectId: `u-${i}`, stage: STAGE, attempt: 1, status: 'success', model: 'm-a', tokensIn: 5, tokensOut: 0 })
          : reserve(jobId, `n-${i}`, 10));
      expect(countBy(results.slice(0, 5), 'fulfilled')).toBe(5);
      expect(allBudget(results)).toBe(true);
      const won = countBy(results.slice(5), 'fulfilled');
      expect(won).toBeGreaterThanOrEqual(0);
      expect(won).toBeLessThanOrEqual(5);
      expect(committed(await ledgerRows(env, jobId))).toBeLessThanOrEqual(CAP);
    }
  });
});
