// Round 2 fixer tests: every 200 that is not a usable completion is one terminal, non-retryable error (R2-1).
import * as http from 'http';
import type { AddressInfo } from 'net';
import { callInput, ledgerRows, llm, makeFence, makeGateway, newJob, setupLedgerEnv, teardownLedgerEnv } from '../test/llm-helpers';

let hits = 0;
let raw = '';
const server = http.createServer((req, res) => {
  req.resume();
  req.on('end', () => {
    hits += 1;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(raw);
  });
});

const head = { id: 'c', object: 'chat.completion', created: 1, model: 'm' };
const usage = { prompt_tokens: 12, completion_tokens: 0, total_tokens: 12 };
const bodies: Array<[string, string]> = [
  ['an unparsable body', '{"choices":'],
  ['no choices field', JSON.stringify({ ...head, usage })],
  ['a choice without a message', JSON.stringify({ ...head, choices: [{ index: 0, finish_reason: 'stop' }], usage })],
  ['a message with null content', JSON.stringify({ ...head, choices: [{ index: 0, message: { role: 'assistant', content: null, refusal: null }, finish_reason: 'stop' }], usage })],
];

describe('review r2 fixer: an unusable 200 is terminal', () => {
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

  test.each(bodies)('%s is one paid attempt and a non-retryable failure', async (_name, body) => {
    hits = 0;
    raw = body;
    const jobId = await newJob(env);
    const provider = llm().createOpenAiProvider({ apiKey: 'sk-test-r2', baseUrl });
    const gateway = makeGateway(makeFence(env), provider, { retries: 2 });
    const result: any = await gateway.complete(callInput(jobId));
    const rows = (await ledgerRows(env, jobId)) as any[];
    expect({ hits, ok: result.ok, code: result.code, attempts: result.attempts }).toEqual({
      hits: 1, ok: false, code: 'provider_invalid_request', attempts: 1,
    });
    expect(rows.filter((r) => r.event === 'reserved')).toHaveLength(1);
    expect(rows.filter((r) => r.event === 'settled')).toHaveLength(1);
  });
});
