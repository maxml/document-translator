// Review round 1 of DT-022 (hostile reviewer): money properties of the gateway that the frozen tests do not reach.
import * as http from 'http';
import type { AddressInfo } from 'net';
import {
  callInput, ledgerRows, llm, makeFence, makeGateway, newJob, setupLedgerEnv, success, teardownLedgerEnv, testing,
} from '../test/llm-helpers';

// 200 answers of an OpenAI-compatible endpoint: one without the usage block.
let hits = 0;
const server = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    hits += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-r1', object: 'chat.completion', created: 1, model: 'test-model',
      choices: [{ index: 0, message: { role: 'assistant', content: 'improved', refusal: null }, finish_reason: 'stop' }],
    }));
  });
});

describe('review r1: gateway money properties', () => {
  let env: any;
  let baseUrl = '';
  beforeAll(async () => {
    env = await setupLedgerEnv();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await teardownLedgerEnv(env);
  });

  // DECISIONS.md, ledger: "The cap bounds estimates, not spend ... The gateway (DT-022) must therefore pass an
  // upper-bound estimate for each call". A byte-level tokenizer gives at most one token per UTF-8 byte of the prompt,
  // so a caller's input estimate below that is not an upper bound, and the gateway holds the prompt it sends.
  test('a call whose prompt alone would pass the cap is refused before it is sent, whatever input estimate the caller gives', async () => {
    const jobId = await newJob(env);
    const prompt = 'word '.repeat(800); // 4000 bytes; at 2 micros per input token up to 8000 micros
    const fake = testing().createFakeProvider([success(4000, 1)]);
    const fence = makeFence(env);
    const gateway = makeGateway(fence, fake, { capMicros: 100 });
    const result = await gateway.complete(callInput(jobId, { prompt, estimatedInputTokens: 1, maxOutputTokens: 1 }));
    const rows: any[] = await ledgerRows(env, jobId);
    const spent = rows.reduce((sum, r) => sum + Number(r.cost_micros ?? 0), 0);
    expect({ result, requests: fake.requests.length, spent }).toEqual({
      result: { ok: false, code: 'budget_exceeded', attempts: 0 },
      requests: 0,
      spent: 0,
    });
  });

  // DT-018: a missing token count for a nonzero-priced component makes the cost unknown, never zero; the contract
  // gives the result costMicros: number | null. The provider answered and was paid; the caller must get the text.
  test('a completed answer with a missing output token count returns the text with an unknown cost', async () => {
    const jobId = await newJob(env);
    const fake = testing().createFakeProvider([{ kind: 'success', text: 'paid text', usage: { inputTokens: 120 } }]);
    const gateway = makeGateway(makeFence(env), fake, {});
    let outcome: any;
    try {
      outcome = await gateway.complete(callInput(jobId));
    } catch (error: any) {
      outcome = { threw: `${error?.name}: ${error?.message}` };
    }
    expect(outcome).toMatchObject({ ok: true, text: 'paid text', attempts: 1, costMicros: null });
    const settled = (await ledgerRows(env, jobId) as any[]).find((r) => r.event === 'settled');
    expect(settled.cost_micros).toBeNull();
  });

  // A 200 answer is a call the provider charged for. Retrying it as "unavailable" pays twice for one logical call.
  test('a 200 answer without a usage block through the real adapter is not retried', async () => {
    hits = 0;
    const jobId = await newJob(env);
    const provider = llm().createOpenAiProvider({ apiKey: 'sk-test-r1', baseUrl });
    const gateway = makeGateway(makeFence(env), provider, { retries: 2 });
    const result: any = await gateway.complete(callInput(jobId));
    const reserved = (await ledgerRows(env, jobId) as any[]).filter((r) => r.event === 'reserved');
    expect({ hits, reserved: reserved.length, attempts: result.attempts }).toEqual({ hits: 1, reserved: 1, attempts: 1 });
    expect(result.code).not.toBe('provider_unavailable');
  });
});
