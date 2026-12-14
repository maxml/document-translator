import {
  callInput, errCode, ledgerRows, makeFence, makeGateway, newJob, openTransactions, race,
  setupLedgerEnv, success, teardownLedgerEnv, testing, totals,
} from '../test/llm-helpers';

describe('gateway ledger (integration)', () => {
  let env: any;
  beforeAll(async () => {
    env = await setupLedgerEnv();
  });
  afterAll(async () => {
    await teardownLedgerEnv(env);
  });

  async function fresh(steps: any[], overrides: any = {}, fenceOptions: any = {}) {
    const jobId = await newJob(env);
    const fake = testing().createFakeProvider(steps);
    const fence = makeFence(env, fenceOptions);
    const gateway = makeGateway(fence, fake, overrides);
    return { jobId, fake, fence, gateway };
  }
  const stale = () => Object.assign(new Error('stale'), { code: 'stale_attempt' });
  const rejection = (p: Promise<any>): Promise<any> =>
    p.then(() => { throw new Error('expected a rejection'); }, (e: any) => e);

  it('the reserved row is committed and no transaction is open while the request is in flight', async () => {
    const { jobId, fake, fence, gateway } = await fresh([{ kind: 'delay', ms: 700, then: success() }]);
    let signal!: () => void;
    const requested = new Promise<void>((resolve) => { signal = resolve; });
    fake.onRequest = () => signal();
    const pending = gateway.complete(callInput(jobId));
    await requested;
    const mid = await ledgerRows(env, jobId);
    expect(mid).toHaveLength(1);
    expect(mid[0]).toMatchObject({ event: 'reserved', estimated_cost_micros: 5000 });
    expect(await openTransactions(env)).toBe(0);
    expect(fence.calls.length).toBe(1);
    const res = await pending;
    expect(res.ok).toBe(true);
    expect((await ledgerRows(env, jobId)).map((r: any) => r.event)).toEqual(['reserved', 'settled']);
    expect(fence.calls.length).toBe(2);
  });

  it('a stale holder is refused before any request is sent', async () => {
    const { jobId, fake, fence, gateway } = await fresh([success()], { retries: 2 }, { failAt: { 1: stale() } });
    const e = await rejection(gateway.complete(callInput(jobId)));
    expect(errCode(e)).toBe('stale_attempt');
    expect(fake.requests.length).toBe(0);
    expect(fence.calls.length).toBe(1);
    expect(await ledgerRows(env, jobId)).toHaveLength(0);
  });

  it('a stale holder at settle leaves reserved alone and is not retried', async () => {
    const { jobId, fake, fence, gateway } = await fresh([success(), success()], { retries: 2 }, { failAt: { 2: stale() } });
    const e = await rejection(gateway.complete(callInput(jobId)));
    expect(errCode(e)).toBe('stale_attempt');
    expect(fake.requests.length).toBe(1);
    expect(fence.calls.length).toBe(2);
    const rows = await ledgerRows(env, jobId);
    expect(rows).toHaveLength(1);
    expect(rows[0].event).toBe('reserved');
  });

  it('an error of a fenced write is rethrown unchanged', async () => {
    const boom = new Error('boom');
    const { jobId, fake, gateway } = await fresh([success()], {}, { failAt: { 1: boom } });
    await expect(gateway.complete(callInput(jobId))).rejects.toBe(boom);
    expect(fake.requests.length).toBe(0);
  });

  it('a ledger error other than the cap rejects before any request', async () => {
    const { fake, gateway } = await fresh([success()]);
    const e = await rejection(gateway.complete(callInput('00000000-0000-4000-8000-00000000dead')));
    expect(errCode(e)).toBe('job_not_found');
    expect(fake.requests.length).toBe(0);
  });

  it('a second call of the same logical call after a failure is a new attempt', async () => {
    const { jobId, fake, gateway } = await fresh([{ kind: 'http', status: 500 }, success()]);
    const first = await gateway.complete(callInput(jobId));
    expect(first).toMatchObject({ ok: false, code: 'provider_unavailable', attempts: 1 });
    const second = await gateway.complete(callInput(jobId));
    expect(second).toMatchObject({ ok: true, attempt: 2, attempts: 1 });
    expect(fake.requests.length).toBe(2);
    const rows = await ledgerRows(env, jobId);
    expect(rows.map((r: any) => `${r.attempt}:${r.event}`)).toEqual(['1:reserved', '1:settled', '2:reserved', '2:settled']);
    expect(rows.find((r: any) => r.attempt === 1 && r.event === 'settled').status).toBe('error');
    expect(rows.find((r: any) => r.attempt === 2 && r.event === 'settled')).toMatchObject({ status: 'success', cost_micros: 420 });
    expect((await totals(env, jobId)).total).toMatchObject({ attempts: 2, logicalCalls: 1 });
  });

  it('concurrent calls of one job never pass the cap', async () => {
    const steps = Array.from({ length: 10 }, () => ({ kind: 'delay', ms: 200, then: success() }));
    const { jobId, fake, gateway } = await fresh(steps, { capMicros: 22000 });
    const results = await race(10, (i: number) => gateway.complete(callInput(jobId, { subjectId: 'block-' + i })));
    expect(results.every((r: any) => r.status === 'fulfilled')).toBe(true);
    const values = results.map((r: any) => r.value);
    for (const v of values) expect(v.ok === true || v.code === 'budget_exceeded').toBe(true);
    const okCount = values.filter((v: any) => v.ok).length;
    expect(okCount).toBeGreaterThanOrEqual(4);
    expect(okCount).toBe(fake.requests.length);
    const rows = await ledgerRows(env, jobId);
    const key = (r: any) => `${r.subject_id}|${r.stage}|${r.attempt}`;
    const cost = new Map<string, number>();
    for (const r of rows) if (r.event === 'reserved') cost.set(key(r), r.estimated_cost_micros);
    for (const r of rows) if (r.event === 'settled' && r.cost_micros !== null) cost.set(key(r), r.cost_micros);
    const committed = Array.from(cost.values()).reduce((a, b) => a + b, 0);
    expect(committed).toBeLessThanOrEqual(22000);
    const seen = new Set(rows.map((r: any) => r.subject_id));
    values.forEach((v: any, i: number) => { if (!v.ok) expect(seen.has('block-' + i)).toBe(false); });
  });
});
