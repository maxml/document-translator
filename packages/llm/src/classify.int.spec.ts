import {
  setupLedgerEnv,
  teardownLedgerEnv,
  newJob,
  ledgerRows,
  testing,
  makeFence,
  makeGateway,
  callInput,
  success,
  totals,
} from '../test/llm-helpers';

describe('gateway retries and ledger attempts', () => {
  let env: any;

  beforeAll(async () => {
    env = await setupLedgerEnv();
  });

  afterAll(async () => {
    await teardownLedgerEnv(env);
  });

  async function run(steps: any[], overrides: any = {}) {
    const jobId = await newJob(env);
    const fake = (testing() as any).createFakeProvider(steps);
    const fence = makeFence(env);
    const gateway = makeGateway(fence, fake, overrides);
    const result: any = await gateway.complete(callInput(jobId, {}));
    return { jobId, fake, fence, result };
  }

  const http = (status: number) => ({ kind: 'http', status });
  const drop = { kind: 'drop' };
  const hang = { kind: 'hang' };
  const events = (rows: any[]) => rows.map((r) => `${r.attempt}:${r.event}`);

  const failureCases: any[] = [
    { name: 'http 500 x3', steps: [http(500), http(500), http(500)], code: 'provider_unavailable', costs: [0, 0, 0] },
    { name: 'http 503, drop, http 502', steps: [http(503), drop, http(502)], code: 'provider_unavailable', costs: [0, null, 0] },
    { name: 'drop x3', steps: [drop, drop, drop], code: 'provider_unavailable', costs: [null, null, null] },
    { name: 'hang x3', steps: [hang, hang, hang], code: 'provider_timeout', costs: [null, null, null], aborted: true },
    { name: 'http 429', steps: [http(429)], code: 'provider_quota', costs: [0] },
    { name: 'http 400', steps: [http(400)], code: 'provider_invalid_request', costs: [0] },
    { name: 'http 404', steps: [http(404)], code: 'provider_invalid_request', costs: [0] },
    { name: 'http 422', steps: [http(422)], code: 'provider_invalid_request', costs: [0] },
    { name: 'refusal', steps: [{ kind: 'refusal', usage: { inputTokens: 120, outputTokens: 30 } }], code: 'provider_refused', costs: [420], tokens: [120, 30] },
  ];

  test('each provider failure maps to one class, one retry count and one ledger attempt per request', async () => {
    for (const c of failureCases) {
      const { jobId, fake, fence, result } = await run(c.steps, { retries: 2, timeoutMs: 150 });
      const n = c.costs.length;
      expect({
        name: c.name,
        ok: result.ok,
        code: result.code,
        attempts: result.attempts,
        requests: fake.requests.length,
        writes: fence.calls.length,
      }).toEqual({
        name: c.name,
        ok: false,
        code: c.code,
        attempts: n,
        requests: n,
        writes: 2 * n,
      });
      const rows = await ledgerRows(env, jobId);
      const expectedEvents = c.costs.flatMap((_: unknown, i: number) => [`${i + 1}:reserved`, `${i + 1}:settled`]);
      expect({ name: c.name, events: events(rows) }).toEqual({ name: c.name, events: expectedEvents });
      const settled = rows.filter((r: any) => r.event === 'settled');
      const tokens = c.tokens ? { tokens_in: c.tokens[0], tokens_out: c.tokens[1] } : {};
      const expectedSettled = c.costs.map((cost: number | null, i: number) => ({
        attempt: i + 1,
        status: 'error',
        error_code: c.code,
        cost_micros: cost,
        ...tokens,
      }));
      expect({ name: c.name, settled }).toMatchObject({ name: c.name, settled: expectedSettled });
      if (c.aborted) {
        const aborted = fake.requests.map((q: any) => q.signalAborted());
        expect({ name: c.name, aborted }).toEqual({ name: c.name, aborted: [true, true, true] });
      }
    }
  }, 30000);

  test('a 500 followed by a success leaves attempt 1 failed and attempt 2 succeeded and the ledger refuses nothing', async () => {
    const { jobId, result } = await run([http(500), success(120, 30, 'improved text')], { retries: 1 });
    expect(result).toMatchObject({
      ok: true,
      attempt: 2,
      attempts: 2,
      text: 'improved text',
      costMicros: 420,
    });
    const rows = await ledgerRows(env, jobId);
    expect(events(rows)).toEqual(['1:reserved', '1:settled', '2:reserved', '2:settled']);
    expect(rows[1]).toMatchObject({
      status: 'error',
      error_code: 'provider_unavailable',
      cost_micros: 0,
    });
    expect(rows[3]).toMatchObject({
      status: 'success',
      tokens_in: 120,
      tokens_out: 30,
      cost_micros: 420,
    });
    const { total } = await totals(env, jobId);
    expect(total).toMatchObject({
      logicalCalls: 1,
      attempts: 2,
      costMicros: 420,
      unknownCostAttempts: 0,
      possiblyPaidAttempts: 0,
    });
  });

  test('a dropped connection followed by a success counts one unknown cost attempt', async () => {
    const { jobId, result } = await run([drop, success()], { retries: 1 });
    expect(result).toMatchObject({ ok: true, attempts: 2 });
    const { total } = await totals(env, jobId);
    expect(total).toMatchObject({ costMicros: 420, unknownCostAttempts: 1 });
  });

  test('zero retries sends one request', async () => {
    const { fake, fence, result } = await run([http(503)], { retries: 0 });
    expect(result).toMatchObject({ ok: false, code: 'provider_unavailable', attempts: 1 });
    expect(fake.requests.length).toBe(1);
    expect(fence.calls.length).toBe(2);
  });

  test('the backoff is waited between attempts', async () => {
    const { fake, result } = await run([http(500), success()], { retries: 1, backoffMs: 300 });
    expect(result.ok).toBe(true);
    expect(fake.requests[1].receivedAt - fake.requests[0].receivedAt).toBeGreaterThanOrEqual(280);
  });

  test('a retry that would pass the cap is refused after the first attempt settled', async () => {
    const { jobId, fake, result } = await run([drop, success()], { capMicros: 9000, retries: 1 });
    expect(result).toEqual({ ok: false, code: 'budget_exceeded', attempts: 1 });
    expect(fake.requests.length).toBe(1);
    expect(events(await ledgerRows(env, jobId))).toEqual(['1:reserved', '1:settled']);
  });

  test('a quota answer is not retried even with retries left', async () => {
    const { fake, result } = await run([http(429), success()], { retries: 3 });
    expect(result).toMatchObject({ ok: false, code: 'provider_quota' });
    expect(fake.requests.length).toBe(1);
  });
});
