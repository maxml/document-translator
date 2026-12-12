// Review round 2 of DT-022 (hostile re-review): where the round 1 fixes of F2 and F3 moved the defect.
import * as http from 'http';
import type { AddressInfo } from 'net';
import { callInput, ledgerRows, llm, makeFence, makeGateway, newJob, setupLedgerEnv, teardownLedgerEnv } from '../test/llm-helpers';

// Each test sets the 200 body the stub answers with.
let hits = 0;
let body: unknown = {};
const server = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    hits += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  });
});

function answer(fields: Record<string, unknown>): Record<string, unknown> {
  return { id: 'chatcmpl-r2', object: 'chat.completion', created: 1, model: 'test-model', ...fields };
}

describe('review r2: a 200 answer is a paid call', () => {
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

  // F3 moved: the adapter still throws a plain Error (no status) for a 200 whose choices are empty, so the gateway
  // classifies it as a transport failure and pays for the same logical call 1 + retries times.
  test('a 200 answer with no choice through the real adapter is not retried', async () => {
    hits = 0;
    body = answer({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 0, total_tokens: 12 } });
    const jobId = await newJob(env);
    const provider = llm().createOpenAiProvider({ apiKey: 'sk-test-r2', baseUrl });
    const gateway = makeGateway(makeFence(env), provider, { retries: 2 });
    const result: any = await gateway.complete(callInput(jobId));
    const reserved = (await ledgerRows(env, jobId) as any[]).filter((r) => r.event === 'reserved');
    expect({ hits, reserved: reserved.length, attempts: result.attempts }).toEqual({ hits: 1, reserved: 1, attempts: 1 });
    expect(result.code).not.toBe('provider_unavailable');
  });

  // F2 moved: a token count that is a number but not a count (here 12.5) passes the adapter's typeof check, the ledger's
  // settle rejects it, and the paid answer becomes an exception with its reservation left unsettled. The caller's
  // redelivery then pays again. A count the ledger cannot store must be treated as missing (cost unknown).
  test('a 200 answer with a token count that is not a count returns the text with an unknown cost', async () => {
    hits = 0;
    body = answer({
      choices: [{ index: 0, message: { role: 'assistant', content: 'paid text', refusal: null }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 12.5, completion_tokens: 3, total_tokens: 15.5 },
    });
    const jobId = await newJob(env);
    const provider = llm().createOpenAiProvider({ apiKey: 'sk-test-r2', baseUrl });
    const gateway = makeGateway(makeFence(env), provider, {});
    let outcome: any;
    try {
      outcome = await gateway.complete(callInput(jobId));
    } catch (error: any) {
      outcome = { threw: `${error?.name}: ${error?.code ?? ''} ${error?.message}` };
    }
    expect(outcome).toMatchObject({ ok: true, text: 'paid text', attempts: 1, costMicros: null });
    const settled = (await ledgerRows(env, jobId) as any[]).filter((r) => r.event === 'settled');
    expect(settled).toHaveLength(1);
    expect(settled[0].cost_micros).toBeNull();
  });
});
