import { loadDeadlines } from '../../config/src/deadlines/index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine, type StubEngine } from './testing/stub-engine';
import { createEngineAdapter, EngineError } from './index';

const base = loadDeadlines({ ENGINE_TIMEOUT_S: '1' }).base;
const args = {
  imageDigest: DEFAULT_DIGEST,
  modelsChecksum: DEFAULT_MODELS_CHECKSUM,
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};

const pairs: [string, string][] = [
  ['en', 'fr'],
  ['uk', 'de'],
  ['de', 'uk'],
  ['en', 'en'],
  ['fr', 'en'],
  ['xx', 'en'],
  ['en', 'xx'],
];

// The list the table tests run against: fr exists but can be neither a source nor a target of en.
const restrictedLanguages = [
  { code: 'en', name: 'English', targets: ['uk', 'de'] },
  { code: 'uk', name: 'Ukrainian', targets: ['en'] },
  { code: 'de', name: 'German', targets: ['en'] },
  { code: 'fr', name: 'French', targets: [] },
];

const customLanguages = [
  { code: 'en', name: 'English', targets: ['fr'] },
  { code: 'fr', name: 'French', targets: ['en'] },
];

describe('an unsupported pair is refused before any translate call', () => {
  let stub: StubEngine;
  let adapter: ReturnType<typeof createEngineAdapter>;

  beforeEach(async () => {
    stub = await startStubEngine();
    stub.setLanguages(restrictedLanguages);
    adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
  });

  afterEach(async () => {
    await stub.close();
  });

  const signal = () => new AbortController().signal;

  const translate = (source: string, target: string) =>
    adapter.translate(
      { text: 'Hello', format: 'text', source, target, requestId: 'test-request' },
      signal(),
    );

  it.each(pairs)('%s to %s is refused by translate', async (source, target) => {
    const promise = translate(source, target);
    await expect(promise).rejects.toBeInstanceOf(EngineError);
    await expect(promise).rejects.toMatchObject({
      code: 'unsupported_language_pair',
      details: { source, target },
    });
    expect(stub.count('/translate')).toBe(0);
  });

  it.each(pairs)('%s to %s is refused by checkPair', async (source, target) => {
    const promise = adapter.checkPair({ source, target }, signal());
    await expect(promise).rejects.toBeInstanceOf(EngineError);
    await expect(promise).rejects.toMatchObject({
      code: 'unsupported_language_pair',
      details: { source, target },
    });
    expect(stub.count('/translate')).toBe(0);
  });

  it.each([
    ['en', 'uk'],
    ['en', 'de'],
  ])('%s to %s is supported', async (source, target) => {
    await expect(adapter.checkPair({ source, target }, signal())).resolves.toBeUndefined();
    const result = await translate(source, target);
    expect(typeof result.text).toBe('string');
    expect(stub.count('/translate')).toBe(1);
  });

  it('uses the language list served by the engine', async () => {
    stub.setLanguages(customLanguages);
    const refused = translate('en', 'uk');
    await expect(refused).rejects.toBeInstanceOf(EngineError);
    await expect(refused).rejects.toMatchObject({ code: 'unsupported_language_pair' });
    expect(stub.count('/translate')).toBe(0);

    const result = await translate('en', 'fr');
    expect(typeof result.text).toBe('string');
    expect(stub.count('/translate')).toBe(1);
  });

  it('returns the engine language list', async () => {
    stub.setLanguages(customLanguages);
    await expect(adapter.languages(signal())).resolves.toEqual(customLanguages);
    expect(stub.count('/languages')).toBeGreaterThan(0);
  });

  it('does not translate when the language list is unavailable', async () => {
    stub.on('GET /languages', { status: 503, json: {} });
    const promise = translate('en', 'uk');
    await expect(promise).rejects.toBeInstanceOf(EngineError);
    await expect(promise).rejects.toMatchObject({ code: 'engine_unavailable' });
    expect(stub.count('/translate')).toBe(0);
  });

  it('does not translate when the language list is malformed', async () => {
    stub.on('GET /languages', { status: 200, json: { oops: true } });
    const promise = translate('en', 'uk');
    await expect(promise).rejects.toBeInstanceOf(EngineError);
    await expect(promise).rejects.toMatchObject({ code: 'engine_bad_output' });
    expect(stub.count('/translate')).toBe(0);
  });

  it('does not retry a refusal and remains usable afterwards', async () => {
    const refused = translate('en', 'fr');
    await expect(refused).rejects.toBeInstanceOf(EngineError);
    await expect(refused).rejects.toMatchObject({ code: 'unsupported_language_pair' });
    expect(stub.count('/translate')).toBe(0);

    const result = await translate('en', 'uk');
    expect(typeof result.text).toBe('string');
    expect(stub.count('/translate')).toBe(1);
  });
});
