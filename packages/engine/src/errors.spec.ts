import { loadDeadlines } from '../../config/src/deadlines/index';
import { EngineError, createEngineAdapter } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine, StubEngine } from './testing/stub-engine';

const input = {
  text: 'Hello 2',
  format: 'text',
  source: 'en',
  target: 'uk',
  requestId: 'r1',
};

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected promise to reject');
}

// Above the 20 s test timeout of jest.config.js: a deadline this long cannot fire before the test itself ends.
const NO_DEADLINE_IN_TEST_MS = 60_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCount(stub: StubEngine, count: number): Promise<void> {
  const deadline = Date.now() + 2000;
  while (stub.count('/translate') !== count && Date.now() < deadline) {
    await sleep(10);
  }
  expect(stub.count('/translate')).toBe(count);
}

describe('each engine failure maps to one class and only unavailable is retried once', () => {
  let stub: StubEngine;
  let args: { imageDigest: string; modelsChecksum: string; timeoutMs: number; retries: number };

  beforeEach(async () => {
    stub = await startStubEngine();
    const base = loadDeadlines({ ENGINE_TIMEOUT_S: '0.3' }).base;
    args = {
      imageDigest: DEFAULT_DIGEST,
      modelsChecksum: DEFAULT_MODELS_CHECKSUM,
      timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
      retries: base.ENGINE_RETRIES,
    };
    expect(base.ENGINE_RETRIES).toBe(1);
  });

  afterEach(async () => {
    await stub.close();
  });

  it.each([
    ['network failure', { destroy: true }, 'engine_unavailable', 2],
    ['HTTP 500', { status: 500, json: { error: 'x' } }, 'engine_unavailable', 2],
    ['HTTP 503', { status: 503, json: {} }, 'engine_unavailable', 2],
    ['HTTP 429', { status: 429, json: {} }, 'engine_unavailable', 2],
    ['HTTP 400', { status: 400, json: {} }, 'engine_invalid_request', 1],
    ['invalid JSON', { status: 200, body: 'not json' }, 'engine_bad_output', 1],
    ['missing translation', { status: 200, json: {} }, 'engine_bad_output', 1],
    [
      'numeric translation',
      { status: 200, json: { translatedText: 5 } },
      'engine_bad_output',
      1,
    ],
    [
      'null translation',
      { status: 200, json: { translatedText: null } },
      'engine_bad_output',
      1,
    ],
    ['hung socket', { hang: true }, 'engine_timeout', 1],
  ])('%s', async (_name, reply, expectedCode, expectedRequests) => {
    stub.on('POST /translate', reply as never);
    // Only the hung socket is about the deadline. Every other case gets a deadline longer than the test timeout, so
    // its class depends on the engine's answer alone and never on how fast a loaded machine gets through two attempts.
    const timeoutMs = 'hang' in reply ? args.timeoutMs : NO_DEADLINE_IN_TEST_MS;
    const adapter = createEngineAdapter({ baseUrl: stub.url, ...args, timeoutMs });
    const error = await rejection(adapter.translate(input, new AbortController().signal));
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe(expectedCode);
    expect(stub.count('/translate')).toBe(
      expectedRequests === 2 ? args.retries + 1 : expectedRequests,
    );
  });

  it('recovers after one unavailable response', async () => {
    stub.on('POST /translate', [
      { status: 503, json: {} },
      { status: 200, json: { translatedText: 'uk: Hello 2' } },
    ]);
    const adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
    const result = await adapter.translate(input, new AbortController().signal);
    expect(result.text).toBe('uk: Hello 2');
    expect(stub.count('/translate')).toBe(2);
  });

  it('uses the configured timeout and has no timeout of its own', async () => {
    stub.on('POST /translate', { hang: true });
    const adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
    const started = Date.now();
    const error = await rejection(adapter.translate(input, new AbortController().signal));
    const elapsed = Date.now() - started;
    expect((error as EngineError).code).toBe('engine_timeout');
    expect(elapsed).toBeGreaterThanOrEqual(args.timeoutMs - 20);
    expect(elapsed).toBeLessThan(args.timeoutMs + 700);

    const controller = new AbortController();
    const longer = createEngineAdapter({
      baseUrl: stub.url,
      imageDigest: DEFAULT_DIGEST,
      modelsChecksum: DEFAULT_MODELS_CHECKSUM,
      timeoutMs: args.timeoutMs * 3,
      retries: args.retries,
    });
    const call = longer.translate(input, controller.signal);
    const outcome = call.then(
      () => undefined,
      (failure) => failure,
    );
    await sleep(args.timeoutMs + 200);
    controller.abort();
    const secondError = await outcome;
    expect(secondError).toBeInstanceOf(EngineError);
    expect((secondError as EngineError).code).toBe('aborted');
  });

  it('aborts a hanging request without retrying', async () => {
    stub.on('POST /translate', { hang: true });
    const longBase = loadDeadlines({ ENGINE_TIMEOUT_S: '30' }).base;
    const adapter = createEngineAdapter({
      baseUrl: stub.url,
      imageDigest: DEFAULT_DIGEST,
      modelsChecksum: DEFAULT_MODELS_CHECKSUM,
      timeoutMs: Math.round(longBase.ENGINE_TIMEOUT_S * 1000),
      retries: longBase.ENGINE_RETRIES,
    });
    const controller = new AbortController();
    const call = adapter.translate(input, controller.signal);
    await waitForCount(stub, 1);
    const abortedAt = Date.now();
    controller.abort();
    const error = await rejection(call);
    expect((error as EngineError).code).toBe('aborted');
    expect(Date.now() - abortedAt).toBeLessThanOrEqual(1000);
    expect(stub.count('/translate')).toBe(1);
    await sleep(150);
    expect(stub.count('/translate')).toBe(1);
  });

  it('does not send a request for a signal that is already aborted', async () => {
    const adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
    const controller = new AbortController();
    controller.abort();
    const error = await rejection(adapter.translate(input, controller.signal));
    expect((error as EngineError).code).toBe('aborted');
    expect(stub.count('/translate')).toBe(0);
  });

  it('aborts during a retry without making another request', async () => {
    stub.on('POST /translate', [{ status: 503, json: {} }, { hang: true }]);
    const adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
    const controller = new AbortController();
    const call = adapter.translate(input, controller.signal);
    await waitForCount(stub, 2);
    controller.abort();
    const error = await rejection(call);
    expect((error as EngineError).code).toBe('aborted');
    await sleep(150);
    expect(stub.count('/translate')).toBe(2);
  });

  it('requires a signal before sending a request', async () => {
    const adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
    const error = await rejection((adapter.translate as any)(input));
    expect(error).toBeInstanceOf(Error);
    expect(stub.count('/translate')).toBe(0);
  });

  it('requires explicit timeout and retry settings', () => {
    const create = createEngineAdapter as (options: any) => unknown;
    // Every case carries a valid imageDigest, so only the timeout or retry setting can make it throw.
    const own = { baseUrl: stub.url, imageDigest: DEFAULT_DIGEST };
    expect(() => create({ ...own, timeoutMs: args.timeoutMs, retries: args.retries })).not.toThrow();
    expect(() => create({ ...own })).toThrow();
    expect(() => create({ ...own, timeoutMs: args.timeoutMs })).toThrow();
    expect(() => create({ ...own, retries: 1 })).toThrow();
    expect(() => create({ ...own, timeoutMs: -1, retries: 1 })).toThrow();
    expect(() => create({ ...own, timeoutMs: NaN, retries: 1 })).toThrow();
  });

  it('does not follow redirects to another engine', async () => {
    const other = await startStubEngine();
    try {
      stub.on('POST /translate', { redirect: other.url + '/translate' });
      const adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
      const error = await rejection(adapter.translate(input, new AbortController().signal));
      expect(error).toBeInstanceOf(EngineError);
      expect(other.requests).toHaveLength(0);
    } finally {
      await other.close();
    }
  });

  it('never accepts a successful-looking body from HTTP 500', async () => {
    stub.on('POST /translate', {
      status: 500,
      json: { translatedText: 'uk: Hello 2' },
    });
    const adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
    const error = await rejection(adapter.translate(input, new AbortController().signal));
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe('engine_unavailable');
    expect(stub.count('/translate')).toBe(args.retries + 1);
  });
});
