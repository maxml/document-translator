import {
  callInput,
  ledgerRows,
  makeFence,
  makeGateway,
  newJob,
  setupLedgerEnv,
  success,
  teardownLedgerEnv,
  testing,
  totals,
} from '../test/llm-helpers';

describe('LLM accounting', () => {
  let env: Awaited<ReturnType<typeof setupLedgerEnv>>;
  beforeAll(async () => {
    env = await setupLedgerEnv();
  });
  afterAll(async () => {
    await teardownLedgerEnv(env);
  });

  async function fresh(steps: any[], overrides: any = {}, shared?: any) {
    const jobId = await newJob(env);
    const fake = shared ?? (testing() as any).createFakeProvider(steps);
    const fence = makeFence(env);
    const gateway: any = makeGateway(fence, fake, overrides);
    return { jobId, fake, fence, gateway };
  }

  async function pair(jobId: string) {
    const rows: any[] = await ledgerRows(env, jobId);
    const by = (event: string) => rows.find((r) => r.event === event);
    return { rows, reserved: by('reserved'), settled: by('settled') };
  }

  test('stated prices and token counts give the stated cost', async () => {
    // (a) default prices: 2 micros per million input tokens, 6 per million output tokens
    const a = await fresh([success()]);
    const inputA: any = callInput(a.jobId);
    const resA: any = await a.gateway.complete(inputA);
    expect(resA.ok).toBe(true);
    expect(resA.costMicros).toBe(420); // 120*2 + 30*6 = 240 + 180 = 420
    expect(resA.usage).toEqual({ inputTokens: 120, outputTokens: 30 });
    expect(a.fence.calls.length).toBe(2); // reserve + settle
    for (const call of a.fence.calls) {
      expect(call.held).toBe(inputA.held);
      expect(call.rows).toBe(1);
    }
    expect(a.fake.requests.length).toBe(1);
    expect(a.fake.requests[0].request).toEqual({
      model: 'test-model',
      prompt: inputA.prompt,
      maxOutputTokens: 500,
    });
    const pa = await pair(a.jobId);
    expect(pa.rows.length).toBe(2);
    expect(pa.reserved).toMatchObject({ estimated_cost_micros: 5000, tokens_in: 0, tokens_out: 0 }); // 1000*2 + 500*6 = 5000
    expect(pa.settled).toMatchObject({ status: 'success', model: 'test-model', tokens_in: 120, tokens_out: 30, cost_micros: 420, estimated_cost_micros: 0 });
    expect(pa.settled.cost_micros).not.toBe(5000); // settled cost is not the estimate
    const ta: any = await totals(env, a.jobId);
    expect(ta.total).toMatchObject({ costMicros: 420, tokensIn: 120, tokensOut: 30, attempts: 1, unknownCostAttempts: 0 });

    // (b) other prices: 3 and 15 micros per million tokens
    const b = await fresh([success(2000, 400)], {
      model: 'other-model',
      prices: { 'other-model': { inputMicrosPerMillion: 3000000, outputMicrosPerMillion: 15000000 } },
    });
    const resB: any = await b.gateway.complete(callInput(b.jobId));
    expect(resB.ok).toBe(true);
    const pb = await pair(b.jobId);
    expect(pb.reserved.estimated_cost_micros).toBe(10500); // 1000*3 + 500*15 = 3000 + 7500 = 10500
    expect(pb.settled).toMatchObject({ model: 'other-model', cost_micros: 12000 }); // 2000*3 + 400*15 = 6000 + 6000 = 12000

    // (c) rounding up
    const c = await fresh([success(3, 1)], {
      prices: { 'test-model': { inputMicrosPerMillion: 1500000, outputMicrosPerMillion: 1000000 } },
    });
    const resC: any = await c.gateway.complete(callInput(c.jobId, { estimatedInputTokens: 1001, maxOutputTokens: 1 }));
    expect(resC.ok).toBe(true);
    const pc = await pair(c.jobId);
    expect(pc.reserved.estimated_cost_micros).toBe(1503); // 1001*1.5 + 1*1 = 1502.5 -> 1503
    expect(pc.settled.cost_micros).toBe(6); // 3*1.5 + 1*1 = 5.5 -> 6
  });

  test('the call that would pass the cap is refused before it is sent', async () => {
    const { jobId, fake, fence, gateway } = await fresh([success(), success()], { capMicros: 5400 });
    const r1: any = await gateway.complete(callInput(jobId));
    expect(r1.ok).toBe(true);
    expect(r1.costMicros).toBe(420);
    const r2 = await gateway.complete(callInput(jobId, { subjectId: 'block-2' }));
    expect(r2).toEqual({ ok: false, code: 'budget_exceeded', attempts: 0 }); // 420 + 5000 = 5420 > 5400
    expect(fake.requests.length).toBe(1);
    const rows: any[] = await ledgerRows(env, jobId);
    expect(rows.length).toBe(2); // call 1 reserved + settled
    expect(rows.filter((r) => r.subject_id === 'block-2').length).toBe(0);
    expect(fence.calls.length).toBe(3); // 2 for call 1 + the refused reserve
    // second job: the estimate alone passes the cap
    const s = await fresh([success()], { capMicros: 4999 });
    const r3 = await s.gateway.complete(callInput(s.jobId));
    expect(r3).toEqual({ ok: false, code: 'budget_exceeded', attempts: 0 }); // 5000 > 4999
    expect(s.fake.requests.length).toBe(0);
    expect((await ledgerRows(env, s.jobId)).length).toBe(0);
  });

  test('a call that reaches the cap exactly is allowed', async () => {
    const { jobId, fake, gateway } = await fresh([success(), success(), success()], { capMicros: 5420 });
    const r1 = await gateway.complete(callInput(jobId));
    expect(r1.ok).toBe(true);
    expect(r1.costMicros).toBe(420);
    const r2 = await gateway.complete(callInput(jobId, { subjectId: 'block-2' }));
    expect(r2.ok).toBe(true); // 420 + 5000 = 5420 equals the cap
    expect(fake.requests.length).toBe(2);
    const r3 = await gateway.complete(callInput(jobId, { subjectId: 'block-3' }));
    expect(r3).toMatchObject({ ok: false, code: 'budget_exceeded' }); // 840 + 5000 = 5840 > 5420
    expect(fake.requests.length).toBe(2);
  });

  test('the cap of one job does not limit another job', async () => {
    const shared = (testing() as any).createFakeProvider([success(), success()]);
    const a = await fresh([], { capMicros: 5000 }, shared);
    const b = await fresh([], { capMicros: 5000 }, shared);
    const ra: any = await a.gateway.complete(callInput(a.jobId));
    expect(ra.ok).toBe(true); // 0 + 5000 equals the cap 5000
    expect(ra.costMicros).toBe(420);
    const rb: any = await b.gateway.complete(callInput(b.jobId));
    expect(rb.ok).toBe(true); // job B has its own committed cost 0, so 0 + 5000 = 5000
    expect(rb.costMicros).toBe(420);
    expect((await ledgerRows(env, a.jobId)).length).toBe(2);
    expect((await ledgerRows(env, b.jobId)).length).toBe(2);
  });
});
