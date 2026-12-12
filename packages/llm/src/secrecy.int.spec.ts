import {
  setupLedgerEnv, teardownLedgerEnv, newJob, ledgerRows,
  testing, makeFence, makeGateway, callInput, success, captureOutput,
  PROMPT_MARKER, sleep,
} from '../test/llm-helpers';

describe('LLM secrecy integration', () => {
  let env: any;
  beforeAll(async () => { env = await setupLedgerEnv(); });
  afterAll(async () => { await teardownLedgerEnv(env); });

  it('no prompt text appears in any output, result, error or ledger row', async () => {
    const scenarios: Array<any> = [
      { name: 'success',
        script: [success()],
      },
      { name: 'retry',
        script: [{ kind: 'http', status: 500 }, success()],
        overrides: { retries: 1 },
      },
      { name: 'drop',
        script: [{ kind: 'drop' }, { kind: 'drop' }],
        overrides: { retries: 1 },
      },
      { name: 'timeout',
        script: [{ kind: 'hang' }],
        overrides: { timeoutMs: 150 },
      },
      { name: 'quota',
        script: [{ kind: 'http', status: 429 }],
      },
      { name: 'invalid request',
        script: [{ kind: 'http', status: 400 }],
      },
      { name: 'refusal',
        script: [{ kind: 'refusal', usage: { inputTokens: 5, outputTokens: 1 } }],
      },
      { name: 'budget refusal',
        script: [success()],
        overrides: { capMicros: 100 },
      },
      { name: 'abort',
        script: [{ kind: 'hang' }],
        abort: true,
      },
      { name: 'stale holder',
        script: [success()],
        failAt: { 1: Object.assign(new Error('stale'), { code: 'stale_attempt' }) },
        rejects: true,
      },
    ];
    expect(scenarios.length).toBeGreaterThanOrEqual(10);
    for (const scenario of scenarios) {
      const jobId = await newJob(env);
      const fake = testing().createFakeProvider(scenario.script);
      const fence = makeFence(env, { failAt: scenario.failAt });
      const gateway = makeGateway(fence, fake, scenario.overrides);
      const controller: AbortController | undefined =
        scenario.abort ? new AbortController() : undefined;
      const input = callInput(jobId, controller ? { signal: controller.signal } : {});
      const captured = await captureOutput(async () => {
        try {
          if (!controller) return await gateway.complete(input);
          const pending = gateway.complete(input);
          while (fake.requests.length === 0) await sleep(1);
          const timer = setTimeout(() => controller.abort(), 100);
          try { return await pending; } finally { clearTimeout(timer); }
        } catch (error) {
          const e = error as any;
          return { name: e?.name, message: e?.message, stack: e?.stack, code: e?.code };
        }
      });
      const serialized = JSON.stringify(captured.value);
      const rows = await ledgerRows(env, jobId);
      expect(captured.output).not.toContain(PROMPT_MARKER);
      expect(serialized).not.toContain(PROMPT_MARKER);
      expect(JSON.stringify(rows)).not.toContain(PROMPT_MARKER);
      if (fake.requests.length > 0) {
        expect(fake.requests[0].request.prompt).toContain(PROMPT_MARKER);
      }
      if (scenario.rejects) expect(captured.value).toHaveProperty('name');
    }
  });

  it('a settled row stores token counts and not text', async () => {
    const jobId = await newJob(env);
    const fake = testing().createFakeProvider([success()]);
    const fence = makeFence(env, {});
    const gateway = makeGateway(fence, fake);
    await gateway.complete(callInput(jobId, {}));
    const rows = await ledgerRows(env, jobId);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(
      (row: any) => Object.values(row).every(
        (value: any) => typeof value !== 'string' || value.length <= 80,
      ),
    )).toBe(true);
    const columns = Object.keys(rows[0] as any);
    expect(columns.some((key) => ['prompt', 'text', 'content', 'response'].includes(key)))
      .toBe(false);
  });
});
