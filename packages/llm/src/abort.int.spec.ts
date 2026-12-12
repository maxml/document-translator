import {
  callInput, ledgerRows, makeFence, makeGateway, newJob,
  setupLedgerEnv, sleep, success, teardownLedgerEnv, testing, totals,
} from '../test/llm-helpers';

describe('gateway abort', () => {
  let env: any;
  beforeAll(async () => { env = await setupLedgerEnv(); });
  afterAll(async () => { await teardownLedgerEnv(env); });

  async function startAborted(overrides: any = {}) {
    const jobId: any = await newJob(env);
    const controller = new AbortController();
    const fake: any = testing().createFakeProvider([{ kind: 'hang' }]);
    const fence: any = makeFence(env);
    const gateway: any = makeGateway(fence, fake, overrides);
    let notify!: () => void;
    const requested = new Promise<void>((r) => { notify = r; });
    fake.onRequest = () => notify();
    const pending: Promise<any> = gateway.complete(callInput(jobId, { signal: controller.signal }));
    await requested;
    return { jobId, fake, fence, controller, pending };
  }

  async function waitForRequests(fake: any, n: number) {
    for (let i = 0; i < 200 && fake.requests.length < n; i++) await sleep(10);
  }

  it('a call aborted while the fake provider stalls is cancelled, settled as aborted with an unknown cost and not retried', async () => {
    const { jobId, fake, fence, controller, pending } = await startAborted({ retries: 2 });
    controller.abort();
    expect(await pending).toEqual({ ok: false, code: 'provider_aborted', attempts: 1 });
    expect(fake.requests.length).toBe(1);
    await sleep(300);
    expect(fake.requests.length).toBe(1);
    expect(fake.requests[0].signalAborted()).toBe(true);
    const rows = await ledgerRows(env, jobId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ event: 'reserved', attempt: 1, estimated_cost_micros: 5000 });
    expect(rows[1]).toMatchObject({
      event: 'settled', attempt: 1, status: 'error', error_code: 'provider_aborted', model: 'test-model',
      tokens_in: 0, tokens_out: 0, cost_micros: null,
    });
    expect(fence.calls.length).toBe(2);
    const t: any = await totals(env, jobId);
    expect(t.total.attempts).toBe(1);
    expect(t.total.unknownCostAttempts).toBe(1);
    expect(t.total.costMicros).toBe(0);
    expect(t.total.possiblyPaidAttempts).toBe(0);
  });

  it('an aborted call leaves no attempt with reserved alone', async () => {
    const { jobId, controller, pending } = await startAborted();
    controller.abort();
    await pending;
    const rows: any[] = await ledgerRows(env, jobId);
    const reserved = rows.filter((r) => r.event === 'reserved');
    expect(reserved.length).toBeGreaterThan(0);
    for (const r of reserved) {
      const settled = rows.filter((s) => s.event === 'settled' && s.attempt === r.attempt);
      expect(settled).toHaveLength(1);
    }
  });

  it('a call aborted before it starts sends nothing', async () => {
    const jobId: any = await newJob(env);
    const fake: any = testing().createFakeProvider([success()]);
    const fence: any = makeFence(env);
    const gateway: any = makeGateway(fence, fake, {});
    const res = await gateway.complete(callInput(jobId, { signal: AbortSignal.abort() }));
    expect(res).toEqual({ ok: false, code: 'provider_aborted', attempts: 0 });
    expect(fake.requests.length).toBe(0);
    expect(fence.calls.length).toBe(0);
    expect(await ledgerRows(env, jobId)).toEqual([]);
  });

  it('an abort during the backoff wait makes no second request', async () => {
    const jobId: any = await newJob(env);
    const controller = new AbortController();
    const fake: any = testing().createFakeProvider([{ kind: 'http', status: 500 }, success()]);
    const fence: any = makeFence(env);
    const gateway: any = makeGateway(fence, fake, { retries: 1, backoffMs: 5000 });
    const pending: Promise<any> = gateway.complete(callInput(jobId, { signal: controller.signal }));
    await waitForRequests(fake, 1);
    await sleep(300);
    controller.abort();
    const res = await Promise.race([pending, sleep(2000).then(() => 'timeout')]);
    expect(res).toEqual({ ok: false, code: 'provider_aborted', attempts: 1 });
    await sleep(100);
    expect(fake.requests.length).toBe(1);
    const rows: any[] = await ledgerRows(env, jobId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ event: 'reserved', attempt: 1 });
    expect(rows[1]).toMatchObject({ event: 'settled', attempt: 1, error_code: 'provider_unavailable' });
    expect(rows.filter((r) => r.attempt === 2)).toHaveLength(0);
  });

  it('a call that completes before the abort is not changed by it', async () => {
    const jobId: any = await newJob(env);
    const controller = new AbortController();
    const fake: any = testing().createFakeProvider([success()]);
    const gateway: any = makeGateway(makeFence(env), fake, {});
    const res = await gateway.complete(callInput(jobId, { signal: controller.signal }));
    expect(res.ok).toBe(true);
    const before = await ledgerRows(env, jobId);
    controller.abort();
    await sleep(100);
    const after: any[] = await ledgerRows(env, jobId);
    expect(after).toEqual(before);
    expect(after).toHaveLength(2);
    expect(after[0].event).toBe('reserved');
    expect(after[1]).toMatchObject({ event: 'settled', status: 'success', cost_micros: 420 });
  });

  it('aborting one call does not touch another call of the same job', async () => {
    const jobId: any = await newJob(env);
    const c1 = new AbortController();
    const c2 = new AbortController();
    const fake: any = testing().createFakeProvider([{ kind: 'hang' }, success()]);
    const gateway: any = makeGateway(makeFence(env), fake, {});
    const p1: Promise<any> = gateway.complete(callInput(jobId, { subjectId: 'block-1', signal: c1.signal }));
    await waitForRequests(fake, 1);
    const p2: Promise<any> = gateway.complete(callInput(jobId, { subjectId: 'block-2', signal: c2.signal }));
    await waitForRequests(fake, 2);
    c1.abort();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.code).toBe('provider_aborted');
    expect(r2.ok).toBe(true);
    const rows: any[] = await ledgerRows(env, jobId);
    const s1 = rows.filter((r) => r.subject_id === 'block-1' && r.event === 'settled');
    const s2 = rows.filter((r) => r.subject_id === 'block-2' && r.event === 'settled');
    expect(s1).toHaveLength(1);
    expect(s1[0]).toMatchObject({ status: 'error', error_code: 'provider_aborted' });
    expect(s2).toHaveLength(1);
    expect(s2[0]).toMatchObject({ status: 'success' });
  });
});
