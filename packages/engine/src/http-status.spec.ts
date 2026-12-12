import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { createEngineAdapter } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine, StubEngine } from './testing/stub-engine';

// The worker tells three cases apart by what this error carries: an engine that is away, an engine that is up and
// failed on one text, and an engine that took the text and was lost on it.
interface Failure { name: string; code: string; httpStatus?: number; lostAtWork?: boolean }

async function failureOf(baseUrl: string, options: { timeoutMs?: number; retries?: number } = {}): Promise<Failure> {
  const adapter = createEngineAdapter({
    baseUrl, imageDigest: DEFAULT_DIGEST, modelsChecksum: DEFAULT_MODELS_CHECKSUM, timeoutMs: options.timeoutMs ?? 1000, retries: options.retries ?? 1,
  });
  try {
    await adapter.translate({ text: 'Hello 2', format: 'text', source: 'en', target: 'uk', requestId: 'r1' }, new AbortController().signal);
  } catch (error) {
    return error as Failure;
  }
  throw new Error('the call did not fail');
}

describe('what a failed engine call says about the engine', () => {
  let stub: StubEngine;
  beforeEach(async () => { stub = await startStubEngine(); });
  afterEach(async () => { await stub.close(); });

  it.each([
    ['a connection dropped on the text', { destroy: true }, { code: 'engine_unavailable', httpStatus: undefined, lostAtWork: true }],
    ['no answer to the text in time', { hang: true }, { code: 'engine_timeout', httpStatus: undefined, lostAtWork: true }],
    ['503 to the text', { status: 503, json: {} }, { code: 'engine_unavailable', httpStatus: 503, lostAtWork: undefined }],
    ['500 to the text', { status: 500, json: {} }, { code: 'engine_unavailable', httpStatus: 500, lostAtWork: undefined }],
  ])('%s', async (_name, answer, expected) => {
    stub.on('POST /translate', answer);
    const { name, code, httpStatus, lostAtWork } = await failureOf(stub.url, { timeoutMs: 300 });
    expect({ name, code, httpStatus, lostAtWork }).toEqual({ name: 'EngineError', ...expected });
  });

  it.each([['dropped', { destroy: true }], ['hanging', { hang: true }]])(
    'an engine lost before it got the text (%s) was not lost at work', async (_name, answer) => {
      stub.on('GET /languages', answer);
      expect((await failureOf(stub.url, { timeoutMs: 300 })).lostAtWork).toBeUndefined();
    });

  it('an engine that refuses the connection was not lost at work', async () => {
    const server = createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const failure = await failureOf(`http://127.0.0.1:${port}`);
    expect(failure.code).toBe('engine_unavailable');
    expect(failure.lostAtWork).toBeUndefined();
  });

  it('an engine that dies on the text and is still starting at the second attempt was lost at work', async () => {
    stub.on('POST /translate', [{ destroy: true }, { status: 503, json: {} }]);
    expect(await failureOf(stub.url)).toMatchObject({ code: 'engine_unavailable', lostAtWork: true });
  });
});
