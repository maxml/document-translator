import { loadDeadlines } from '../../config/src/deadlines/index';
import { EngineError, createEngineAdapter, MIN_DETECT_LENGTH } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine } from './testing/stub-engine';

const base = loadDeadlines({ ENGINE_TIMEOUT_S: '1' }).base;
const args = {
  imageDigest: DEFAULT_DIGEST,
  modelsChecksum: DEFAULT_MODELS_CHECKSUM,
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};
const LONG = 'The quick brown fox jumps over the lazy dog. '.repeat(
  Math.max(2, Math.ceil(MIN_DETECT_LENGTH / 20)),
);

let stub: Awaited<ReturnType<typeof startStubEngine>>;
let adapter: ReturnType<typeof createEngineAdapter>;

async function expectEngineError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(EngineError);
  await expect(promise).rejects.toHaveProperty('code', code);
}

describe('detection returns a listed language with a confidence or undetermined', () => {
  beforeEach(async () => {
    stub = await startStubEngine();
    adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
  });

  afterEach(async () => {
    await stub.close();
  });

  it('detects a long sample and sends it to the engine', async () => {
    expect(Number.isInteger(MIN_DETECT_LENGTH)).toBe(true);
    expect(MIN_DETECT_LENGTH).toBeGreaterThan(0);
    const result = await adapter.detect(LONG, new AbortController().signal);
    expect(result).toMatchObject({ status: 'detected', language: 'en' });
    const confidence = result.status === 'detected' ? result.confidence : NaN;
    expect(Number.isFinite(confidence)).toBe(true);
    expect(confidence).toBeGreaterThanOrEqual(0);
    expect(confidence).toBeLessThanOrEqual(100);
    expect(stub.count('/detect')).toBe(1);
    expect(stub.requests[0]).toMatchObject({
      method: 'POST',
      path: '/detect',
      body: { q: LONG },
    });
  });

  it('returns undetermined for a sample shorter than the minimum', async () => {
    const result = await adapter.detect(
      'a'.repeat(MIN_DETECT_LENGTH - 1),
      new AbortController().signal,
    );
    expect(result).toEqual({ status: 'undetermined' });
    expect(result).not.toHaveProperty('language');
  });

  it('detects a sample exactly at the minimum length', async () => {
    const result = await adapter.detect(
      'a'.repeat(MIN_DETECT_LENGTH),
      new AbortController().signal,
    );
    expect(result).toMatchObject({ status: 'detected', language: 'en' });
  });

  it('returns undetermined for an empty sample', async () => {
    await expect(adapter.detect('', new AbortController().signal)).resolves.toEqual({
      status: 'undetermined',
    });
  });

  it('does not return a language that is not listed by the engine', async () => {
    stub.on('POST /detect', { status: 200, json: [{ confidence: 99, language: 'xx' }] });
    await expect(adapter.detect(LONG, new AbortController().signal)).resolves.toEqual({
      status: 'undetermined',
    });
  });

  it('chooses the highest-confidence candidate regardless of array order', async () => {
    const candidates = [
      { confidence: 20, language: 'de' },
      { confidence: 80, language: 'fr' },
      { confidence: 5, language: 'en' },
    ];
    stub.on('POST /detect', [
      { status: 200, json: candidates },
      { status: 200, json: [...candidates].reverse() },
    ]);
    for (let i = 0; i < 2; i += 1) {
      await expect(adapter.detect(LONG, new AbortController().signal)).resolves.toMatchObject({
        status: 'detected',
        language: 'fr',
      });
    }
  });

  it('uses the language list served by the engine', async () => {
    stub.setLanguages([
      { code: 'en', name: 'English', targets: ['fr'] },
      { code: 'fr', name: 'French', targets: ['en'] },
    ]);
    stub.on('POST /detect', [
      { status: 200, json: [{ confidence: 90, language: 'de' }] },
      { status: 200, json: [{ confidence: 90, language: 'fr' }] },
    ]);
    await expect(adapter.detect(LONG, new AbortController().signal)).resolves.toEqual({
      status: 'undetermined',
    });
    await expect(adapter.detect(LONG, new AbortController().signal)).resolves.toMatchObject({
      status: 'detected',
      language: 'fr',
    });
  });

  it('handles empty candidate lists and rejects malformed output', async () => {
    stub.on('POST /detect', [
      { status: 200, json: [] },
      { status: 200, json: { oops: 1 } },
    ]);
    await expect(adapter.detect(LONG, new AbortController().signal)).resolves.toEqual({
      status: 'undetermined',
    });
    await expectEngineError(
      adapter.detect(LONG, new AbortController().signal),
      'engine_bad_output',
    );
  });

  it('maps engine failures to closed error classes and applies retries', async () => {
    const failures = Array.from({ length: args.retries + 1 }, () => ({
      status: 503,
      json: {},
    }));
    stub.on('POST /detect', [...failures, { hang: true }]);
    await expectEngineError(adapter.detect(LONG, new AbortController().signal), 'engine_unavailable');
    expect(stub.count('/detect')).toBe(args.retries + 1);
    await expectEngineError(adapter.detect(LONG, new AbortController().signal), 'engine_timeout');
    expect(stub.count('/detect')).toBe(args.retries + 2);
  });

  it('rejects aborted and missing signals without making requests', async () => {
    const controller = new AbortController();
    controller.abort();
    await expectEngineError(adapter.detect(LONG, controller.signal), 'aborted');
    expect(stub.count('/detect')).toBe(0);
    await expect((adapter.detect as any)(LONG)).rejects.toBeDefined();
    expect(stub.count('/detect')).toBe(0);
  });
});
