import { callInput, errCode, heldFor, ledgerRows, llm, makeFence, makeGateway, MODEL, newJob, PRICES, setupLedgerEnv, success, teardownLedgerEnv, testing } from '../test/llm-helpers';

function expectInvalid(build: () => unknown) {
  let caught: unknown;
  try {
    build();
  } catch (error) {
    caught = error;
  }
  expect(errCode(caught)).toBe('invalid_config');
}

describe('LLM gateway config', () => {
  let env: any;
  beforeAll(async () => { env = await setupLedgerEnv(); });
  afterAll(async () => { await teardownLedgerEnv(env); });

  test('the gateway cannot be built without a timeout, a hung request ends at it, and a stage declared as resend is refused', async () => {
    const fence = makeFence(env);
    const fake: any = testing().createFakeProvider([success()]);
    for (const name of ['timeoutMs', 'retries', 'backoffMs']) {
      expectInvalid(() => makeGateway(fence, fake, { [name]: undefined } as any));
    }
    expect(() => makeGateway(fence, fake, { timeoutMs: 1, retries: 0, backoffMs: 0 })).not.toThrow();

    const jobId = await newJob(env);
    const hanging: any = testing().createFakeProvider([{ kind: 'hang' }]);
    const gateway: any = makeGateway(fence, hanging, { timeoutMs: 200 });
    const started = Date.now();
    const result = await gateway.complete(callInput(jobId));
    const elapsed = Date.now() - started;
    expect(result).toMatchObject({ ok: false, code: 'provider_timeout', attempts: 1 });
    expect(elapsed).toBeGreaterThanOrEqual(180);
    expect(elapsed).toBeLessThan(5000);
    expect(hanging.requests[0].signalAborted()).toBe(true);
    const rows = await ledgerRows(env, jobId);
    expect(rows).toHaveLength(2);
    const reserved = rows.find((row: any) => row.event === 'reserved');
    const settled = rows.find((row: any) => row.event === 'settled');
    expect(reserved.attempt).toBe(1);
    expect(settled.attempt).toBe(1);
    expect(settled.status).toBe('error');
    expect(settled.error_code).toBe('provider_timeout');
    expect(settled.cost_micros).toBeNull();

    let isolatedGateway: any;
    let isolatedFake: any;
    jest.isolateModules(() => {
      const isolatedLedger: any = require('../../ledger/src');
      const isolatedLlm: any = require('../src');
      const isolatedTesting: any = require('../../llm/testing');
      isolatedLedger.defineStage({ name: 'improve', onUnknownOutcome: 'resend' });
      isolatedFake = isolatedTesting.createFakeProvider([success()]);
      isolatedGateway = isolatedLlm.createGateway({
        provider: isolatedFake,
        fencedWrite: () => { throw new Error('the fence must not be called'); },
        model: MODEL,
        prices: PRICES,
        capMicros: 1000000,
        timeoutMs: 2000,
        retries: 0,
        backoffMs: 0,
      });
    });
    const refusedJob = await newJob(env);
    let rejected: unknown;
    try {
      await isolatedGateway.complete(callInput(refusedJob));
    } catch (error) {
      rejected = error;
    }
    expect(errCode(rejected)).toBe('stage_not_allowed');
    expect(isolatedFake.requests).toHaveLength(0);
    expect(await ledgerRows(env, refusedJob)).toEqual([]);
  });

  test('a request that is slow to answer is cut at the timeout too', async () => {
    const jobId = await newJob(env);
    const fence = makeFence(env);
    const fake: any = testing().createFakeProvider([{ kind: 'delay', ms: 800, then: success() }]);
    const gateway: any = makeGateway(fence, fake, { timeoutMs: 200 });
    const started = Date.now();
    const result = await gateway.complete(callInput(jobId));
    expect(result.code).toBe('provider_timeout');
    expect(Date.now() - started).toBeLessThan(3000);
    const rows = await ledgerRows(env, jobId);
    const settled = rows.find((row: any) => row.event === 'settled');
    expect(settled.error_code).toBe('provider_timeout');
  });

  test('a request that answers before the timeout is not cut', async () => {
    const jobId = await newJob(env);
    const fake: any = testing().createFakeProvider([{ kind: 'delay', ms: 100, then: success() }]);
    const gateway: any = makeGateway(makeFence(env), fake, { timeoutMs: 2000 });
    const result = await gateway.complete(callInput(jobId));
    expect(result.ok).toBe(true);
  });

  test('the gateway serves improve and chat and nothing else', async () => {
    const fence = makeFence(env);
    for (const stage of ['chat', 'improve'] as const) {
      const jobId = await newJob(env);
      const fake: any = testing().createFakeProvider([success()]);
      const gateway: any = makeGateway(fence, fake);
      const result = await gateway.complete(callInput(jobId, { stage }));
      expect(result.ok).toBe(true);
    }
    for (const stage of ['engine', 'detect'] as const) {
      const jobId = await newJob(env);
      const fake: any = testing().createFakeProvider([success()]);
      const gateway: any = makeGateway(fence, fake);
      let rejected: unknown;
      try {
        await gateway.complete(callInput(jobId, { stage }));
      } catch (error) {
        rejected = error;
      }
      expect(errCode(rejected)).toBe('stage_not_allowed');
      expect(fake.requests).toHaveLength(0);
      expect(await ledgerRows(env, jobId)).toEqual([]);
    }
  });

  test('a gateway with no provider still demands the timeout, the retries and the backoff', () => {
    expectInvalid(() => makeGateway(makeFence(env), null, { timeoutMs: undefined } as any));
  });

  test('invalid values are refused at construction', () => {
    const fence = makeFence(env);
    const invalid: any[] = [
      { timeoutMs: 0 },
      { timeoutMs: -5 },
      { timeoutMs: NaN },
      { timeoutMs: '60' },
      { retries: -1 },
      { retries: 1.5 },
      { retries: '1' },
      { backoffMs: -1 },
      { backoffMs: NaN },
    ];
    for (const override of invalid) {
      expectInvalid(() => makeGateway(fence, null, override));
    }
  });
});
