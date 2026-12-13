import * as http from 'http';
import type { AddressInfo } from 'net';
import {
  setupLedgerEnv, teardownLedgerEnv, newJob, ledgerRows, llm, makeFence,
  makeGateway, callInput, captureOutput, sleep, PROMPT_MARKER,
} from '../test/llm-helpers';

const KEY = 'sk-test-KEYMARKER-91ab';
type Mode = 'e500' | 'e429' | 'e400' | 'e400model' | 'drop' | 'stall';
const STATUS: Record<string, number> = { e500: 500, e429: 429, e400: 400, e400model: 400 };
const ERR_BODY = JSON.stringify({ error: { message: 'stub error', type: 'stub' } });
// The message echoes the text the request carried on purpose: it must never reach a stored record or a log line.
const ECHO = 'ECHOED-INPUT-TEXT-77';
const modelErrBody = (sent: string): string => JSON.stringify({
  error: { message: `The model does not exist: ${sent}`, type: 'invalid_request_error', param: 'model', code: 'model_not_found' },
});
const REQ = { model: 'test-model', prompt: `hello ${ECHO}`, maxOutputTokens: 16 };

let mode: Mode = 'e500';
let hits = 0;
let closed = 0;
let seen: Array<{ headers: http.IncomingHttpHeaders; body: any }> = [];
const reset = (m: Mode): void => {
  mode = m; hits = 0; closed = 0; seen = [];
};

const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    let body: any = null;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { body = null; }
    hits += 1;
    seen.push({ headers: req.headers, body });
    if (mode === 'drop') { req.socket.destroy(); return; }
    if (mode === 'stall') { req.socket.on('close', () => { closed += 1; }); return; }
    res.writeHead(STATUS[mode], { 'content-type': 'application/json' });
    res.end(mode === 'e400model' ? modelErrBody(String(body?.messages?.[0]?.content ?? '')) : ERR_BODY);
  });
});

describe('llm adapter against a stub server', () => {
  let env: any;
  let provider: any;

  beforeAll(async () => {
    env = await setupLedgerEnv();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    provider = llm().createOpenAiProvider({ apiKey: KEY, baseUrl: `http://127.0.0.1:${port}/v1` });
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await teardownLedgerEnv(env);
  });

  const call = (signal: AbortSignal = new AbortController().signal, timeoutMs = 2000): Promise<unknown> =>
    provider.complete(REQ, { signal, timeoutMs });
  const fail = async (p: Promise<unknown>): Promise<any> => {
    try { await p; } catch (e) { return e; }
    throw new Error('expected a rejection');
  };
  const waitClosed = async (ms: number): Promise<number> => {
    const end = Date.now() + ms;
    while (closed < 1 && Date.now() < end) await sleep(20);
    return closed;
  };
  const run = async (m: Mode, overrides: Record<string, unknown>) => {
    reset(m);
    const jobId = await newJob(env);
    const gateway: any = makeGateway(await makeFence(env), provider, overrides);
    const result: any = await gateway.complete(callInput(jobId, {}));
    return { jobId, result };
  };
  const rowsOf = async (jobId: any, attempt: number, status: string): Promise<any[]> =>
    ((await ledgerRows(env, jobId)) as any[]).filter((r) => r.attempt === attempt && r.status === status);

  it('one provider call sends exactly one request and throws an error with the status', async () => {
    for (const [m, status] of [['e500', 500], ['e429', 429], ['e400', 400]] as Array<[Mode, number]>) {
      reset(m);
      const err = await fail(call());
      expect(err.status).toBe(status);
      expect(hits).toBe(1);
    }
  });

  it('a 400 keeps the status and the provider error code, type and param on the error, and never a message that echoes the input', async () => {
    reset('e400model');
    const err = await fail(call());
    expect(seen[0]!.body.messages[0].content).toContain(ECHO);
    expect(err).toMatchObject({ status: 400, providerCode: 'model_not_found', providerType: 'invalid_request_error', providerParam: 'model' });
    expect(Object.keys(err).sort()).toEqual(['providerCode', 'providerParam', 'providerType', 'status']);
    expect(JSON.stringify([err.message, Object.values(err)])).not.toContain(ECHO);
  });

  it('through the gateway a 400 gives a failure that holds the status and the code, and nothing of the message or the key', async () => {
    const bad = await run('e400model', { retries: 3 });
    expect(hits).toBe(1);
    expect(bad.result).toEqual({
      ok: false, code: 'provider_invalid_request', attempts: 1,
      detail: { status: 400, code: 'model_not_found', type: 'invalid_request_error', param: 'model' },
    });
    const text = JSON.stringify([bad.result, await ledgerRows(env, bad.jobId)]);
    expect(seen[0]!.body.messages[0].content).toContain(PROMPT_MARKER);
    expect(text).not.toContain(PROMPT_MARKER);
    expect(text).not.toContain(KEY);
  });

  it('the key and the model travel in the request', async () => {
    reset('e500');
    await fail(call());
    expect(seen[0].headers.authorization).toBe('Bearer ' + KEY);
    expect(seen[0].body.model).toBe('test-model');
  });

  it('a dropped connection is an error without a status and is not retried by the adapter', async () => {
    reset('drop');
    const err = await fail(call());
    expect(typeof err.status).not.toBe('number');
    expect(err.name).not.toBe('AbortError');
    expect(hits).toBe(1);
  });

  it('an abort cancels the request', async () => {
    reset('stall');
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(), 200);
    const err = await fail(call(ctl.signal));
    expect(err.name).toBe('AbortError');
    expect(await waitClosed(2000)).toBe(1);
  });

  it('through the gateway a 500 gives one request per attempt', async () => {
    const first = await run('e500', { retries: 1 });
    expect(first.result).toMatchObject({ ok: false, code: 'provider_unavailable', attempts: 2 });
    expect(hits).toBe(2);
    for (const attempt of [1, 2]) {
      const reservedRows = ((await ledgerRows(env, first.jobId)) as any[]).filter((r) => r.attempt === attempt && r.event === 'reserved');
      expect(reservedRows).toHaveLength(1);
      const settled = await rowsOf(first.jobId, attempt, 'error');
      expect(settled).toHaveLength(1);
      expect(settled[0].error_code).toBe('provider_unavailable');
      expect(Number(settled[0].cost_micros)).toBe(0);
    }
    await run('e500', { retries: 0 });
    expect(hits).toBe(1);
  });

  it('through the gateway a dropped connection and a stall are classified', async () => {
    const dropped = await run('drop', { retries: 0 });
    expect(dropped.result).toMatchObject({ ok: false, code: 'provider_unavailable' });
    expect(hits).toBe(1);
    const dRow = await rowsOf(dropped.jobId, 1, 'error');
    expect(dRow).toHaveLength(1);
    expect(dRow[0].cost_micros).toBeNull();
    const t0 = Date.now();
    const stalled = await run('stall', { retries: 0, timeoutMs: 250 });
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(stalled.result).toMatchObject({ ok: false, code: 'provider_timeout' });
    expect(hits).toBe(1);
    expect(await waitClosed(2000)).toBe(1);
    const sRow = await rowsOf(stalled.jobId, 1, 'error');
    expect(sRow).toHaveLength(1);
    expect(sRow[0].error_code).toBe('provider_timeout');
    expect(sRow[0].cost_micros).toBeNull();
  });

  it('through the gateway 429 and 400 are not retried', async () => {
    const quota = await run('e429', { retries: 3 });
    expect(quota.result).toMatchObject({ ok: false, code: 'provider_quota', attempts: 1 });
    expect(hits).toBe(1);
    const bad = await run('e400', { retries: 3 });
    expect(bad.result).toMatchObject({ ok: false, code: 'provider_invalid_request', attempts: 1 });
    expect(hits).toBe(1);
  });

  it('the key never appears in output, result or ledger', async () => {
    const { value, output } = await captureOutput(async () => {
      const results: any[] = [];
      const rows: any[] = [];
      for (const m of ['e500', 'drop', 'stall'] as Mode[]) {
        const r = await run(m, { retries: 0, timeoutMs: 250 });
        results.push(r.result);
        rows.push(await ledgerRows(env, r.jobId));
      }
      return { results, rows };
    });
    expect(value.results).toHaveLength(3);
    for (const secret of [KEY, PROMPT_MARKER]) {
      expect(String(output)).not.toContain(secret);
      expect(JSON.stringify(value.results)).not.toContain(secret);
      expect(JSON.stringify(value.rows)).not.toContain(secret);
    }
  });
});
