import { loadDeadlines } from '../../config/src/deadlines/index';
import { createEngineAdapter, EngineError } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODEL_VERSION, startStubEngine } from './testing/stub-engine';
import type { StubEngine } from './testing/stub-engine';

const base = loadDeadlines({ ENGINE_TIMEOUT_S: '1' }).base;
const args = { timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000), retries: base.ENGINE_RETRIES };

type Adapter = ReturnType<typeof createEngineAdapter>;
type Input = Parameters<Adapter['translate']>[0];
type Result = Awaited<ReturnType<Adapter['translate']>>;
type Reply = Parameters<StubEngine['on']>[1];

describe('a translation returns the engine version', () => {
  let stub: StubEngine;

  beforeEach(async () => {
    stub = await startStubEngine();
  });

  afterEach(async () => {
    await stub.close();
  });

  const make = (): Adapter => createEngineAdapter({ baseUrl: stub.url, ...args });
  const input = (text: string, format: Input['format'] = 'text', requestId = 'req-1'): Input => ({
    text,
    format,
    source: 'en',
    target: 'uk',
    requestId,
  });
  const call = (adapter: Adapter, i: Input) => adapter.translate(i, new AbortController().signal);
  const failure = async (p: Promise<unknown>): Promise<unknown> => {
    try {
      await p;
    } catch (e) {
      return e;
    }
    return undefined;
  };

  const triple = (r: Result) => [r.text, r.engineVersion, r.billedChars];

  const cases: Array<[Input['format'], string]> = [
    ['text', 'Hello 2'],
    ['html', '<p>Hello 2</p>'],
  ];
  it.each(cases)('translates format %s and forwards the input', async (format, text) => {
    const i = input(text, format);
    const result = await call(make(), i);
    const keys = Object.keys(result).sort();
    expect(keys).toEqual(['billedChars', 'engineId', 'engineVersion', 'text']);
    expect(result.text).toBe('uk: ' + i.text);
    expect(result.engineId).toBe('libretranslate');
    expect(result.billedChars).toBe(i.text.length);
    const sent = stub.requests.filter((r) => r.path === '/translate');
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toMatchObject({ q: i.text, source: 'en', target: 'uk', format });
  });

  it('engineVersion contains the digest and the model version', async () => {
    const result = await call(make(), input('Hello 2'));
    expect(result.engineVersion).toContain(DEFAULT_DIGEST);
    expect(result.engineVersion).toContain(DEFAULT_MODEL_VERSION);
  });

  it('a new image never serves under the old version', async () => {
    const adapter = make();
    const first = (await call(adapter, input('Hello 2'))).engineVersion;
    const newDigest = 'sha256:' + 'b'.repeat(64);
    stub.setVersion({ imageDigest: newDigest });
    const second = (await call(adapter, input('Hello 2'))).engineVersion;
    expect(second).toContain(newDigest);
    expect(second).not.toContain(DEFAULT_DIGEST);
    stub.setVersion({ modelVersion: 'models-next' });
    const third = (await call(adapter, input('Hello 2'))).engineVersion;
    expect(third).toContain('models-next');
    expect(third).not.toContain(DEFAULT_MODEL_VERSION);
    expect(new Set([first, second, third]).size).toBe(3);
  });

  const unusable: Reply[] = [
    { status: 404, json: {} },
    { status: 200, json: {} },
    { status: 200, json: { imageDigest: 'sha256:abc', modelVersion: 'm' } },
    { status: 200, body: 'no' },
    { destroy: true },
  ];
  it.each(unusable.map((reply) => ({ reply })))('unusable version %#', async ({ reply }) => {
    stub.on('GET /engine-version', reply);
    const error = await failure(call(make(), input('Hello 2')));
    expect(error).toBeInstanceOf(EngineError);
    expect(['engine_unavailable', 'engine_bad_output']).toContain((error as EngineError).code);
  });

  it('the same digest, models and input gave the same output in this run', async () => {
    const adapter = make();
    const i = input('Hello 2');
    const first = await call(adapter, i);
    const runs = [await call(adapter, i), await call(adapter, i), await call(make(), i)];
    for (const r of runs) {
      expect(triple(r)).toEqual(triple(first));
    }
  });

  it('billedChars counts the characters sent, not the answer', async () => {
    stub.on('POST /translate', {
      status: 200,
      json: { translatedText: 'a much longer answer text' },
    });
    const result = await call(make(), input('abcde'));
    expect(result.billedChars).toBe(5);
  });

  it('carries the requestId to the engine', async () => {
    await call(make(), input('Hello 2', 'text', 'req-xyz-7'));
    const seen = JSON.stringify([stub.requests.map((r) => r.headers), stub.requests.map((r) => r.body)]);
    expect(seen).toContain('req-xyz-7');
  });

  it('contacts only the engine', async () => {
    await call(make(), input('Hello 2'));
    const host = new URL(stub.url).host;
    expect(stub.requests.length).toBeGreaterThan(0);
    for (const r of stub.requests) {
      expect(['/languages', '/translate', '/engine-version']).toContain(r.path);
      expect(r.headers['host']).toBe(host);
    }
  });

  it('refuses an empty text before any request', async () => {
    const error = await failure(call(make(), input('')));
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe('engine_invalid_request');
    expect(stub.count('/translate')).toBe(0);
  });
});
