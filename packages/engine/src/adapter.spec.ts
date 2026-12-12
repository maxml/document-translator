import { loadDeadlines } from '../../config/src/deadlines/index';
import { createEngineAdapter, EngineError } from './index';
import {
  DEFAULT_DIGEST,
  DEFAULT_MODELS_CHECKSUM,
  DEFAULT_SPEC_VERSION,
  startStubEngine,
} from './testing/stub-engine';

type Stub = Awaited<ReturnType<typeof startStubEngine>>;
type Adapter = ReturnType<typeof createEngineAdapter>;
type Reply = Parameters<Stub['on']>[1];

const base = loadDeadlines({ ENGINE_TIMEOUT_S: '1' }).base;
const args = {
  imageDigest: DEFAULT_DIGEST,
  modelsChecksum: DEFAULT_MODELS_CHECKSUM,
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};
const OTHER_DIGEST = 'sha256:' + 'b'.repeat(64);
const EN = { code: 'en', name: 'English', targets: ['uk', 'fr'] };
const UK = { code: 'uk', name: 'Ukrainian', targets: ['en'] };
const FR = { code: 'fr', name: 'French', targets: ['en'] };

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('a translation returns the engine version', () => {
  let stub: Stub;

  beforeEach(async () => {
    stub = await startStubEngine();
  });

  afterEach(async () => {
    await stub.close();
  });

  const make = (extra: object = {}): Adapter =>
    createEngineAdapter({ baseUrl: stub.url, ...args, ...extra });

  const run = (adapter: Adapter, text = 'Hello 2', format: 'text' | 'html' = 'text') =>
    adapter.translate(
      { text, format, source: 'en', target: 'uk', requestId: 'req-1' },
      new AbortController().signal,
    );

  it.each([
    ['text', 'Hello 2'],
    ['html', '<p>Hello 2</p>'],
  ] as const)('translates format %s and reports the result shape', async (format, text) => {
    const result = await run(make(), text, format);
    expect(Object.keys(result).sort()).toEqual([
      'billedChars',
      'engineId',
      'engineVersion',
      'text',
    ]);
    expect(result.text).toBe('uk: ' + text);
    expect(result.engineId).toBe('libretranslate');
    expect(result.billedChars).toBe(text.length);
    expect(stub.count('/translate')).toBe(1);
    const body = stub.requests.find((r) => r.path === '/translate')?.body as Record<string, unknown>;
    expect(body.q).toBe(text);
    expect(body.source).toBe('en');
    expect(body.target).toBe('uk');
    expect(body.format).toBe(format);
  });

  it('engineVersion contains the digest and the spec version', async () => {
    const result = await run(make());
    expect(result.engineVersion).toContain(DEFAULT_DIGEST);
    expect(result.engineVersion).toContain(DEFAULT_SPEC_VERSION);
  });

  it('uses the digest of the adapter itself', async () => {
    const result = await run(make({ imageDigest: OTHER_DIGEST }));
    expect(result.engineVersion).toContain(OTHER_DIGEST);
    expect(result.engineVersion).not.toContain(DEFAULT_DIGEST);
  });

  it.each([undefined, '', 'sha256:abc', 'latest', 'sha256:' + 'g'.repeat(64)])(
    'throws synchronously for the image digest %j',
    (imageDigest) => {
      expect(() => make({ imageDigest })).toThrow();
    },
  );

  it('a new engine never serves under the old version', async () => {
    const first = (await run(make())).engineVersion;
    stub.setSpecVersion('1.11.0');
    // The software version is read once per adapter (engine-load.spec.ts): the image is pinned by digest, so another
    // version means another digest and a new adapter. The language list is read on every call.
    const adapter = make();
    const bumped = (await run(adapter)).engineVersion;
    expect(bumped).toContain('1.11.0');
    expect(bumped).not.toContain(DEFAULT_SPEC_VERSION);

    stub.setLanguages([EN, UK]);
    const two = (await run(adapter)).engineVersion;
    stub.setLanguages([EN, UK, FR]);
    const three = (await run(adapter)).engineVersion;
    expect(two).not.toBe(three);

    stub.setLanguages([EN, { ...UK, targets: ['en', 'fr'] }, FR]);
    const retargeted = (await run(adapter)).engineVersion;
    expect(retargeted).not.toBe(three);
    expect(new Set([first, bumped, two, three, retargeted]).size).toBe(5);
  });

  const unusableSpecReplies: Reply[] = [
    { status: 404, json: {} },
    { status: 200, json: {} },
    { status: 200, json: { info: { version: 5 } } },
    { status: 200, body: 'no' },
    { destroy: true },
  ];

  it.each(unusableSpecReplies)('returns no text when GET /spec replies %j', async (reply) => {
    stub.on('GET /spec', reply);
    const error = await failure(run(make()));
    expect(error).toBeInstanceOf(EngineError);
    expect(['engine_unavailable', 'engine_bad_output']).toContain((error as EngineError).code);
  });

  it('the same digest, models and input gave the same output in this run', async () => {
    const adapter = make();
    const triple = (r: Awaited<ReturnType<typeof run>>) => ({
      text: r.text,
      engineVersion: r.engineVersion,
      billedChars: r.billedChars,
    });
    const first = triple(await run(adapter));
    const second = triple(await run(adapter));
    const third = triple(await run(adapter));
    expect(second).toEqual(first);
    expect(third).toEqual(first);
    expect(triple(await run(make()))).toEqual(first);
  });

  it('billedChars counts the characters sent, not the answer', async () => {
    stub.on('POST /translate', {
      status: 200,
      json: { translatedText: 'a much longer answer text' },
    });
    const result = await run(make(), 'abcde');
    expect(result.billedChars).toBe(5);
  });

  it('carries the requestId to the engine', async () => {
    await make().translate(
      { text: 'Hello 2', format: 'text', source: 'en', target: 'uk', requestId: 'req-xyz-7' },
      new AbortController().signal,
    );
    const seen = JSON.stringify([stub.requests.map((r) => r.headers), stub.requests.map((r) => r.body)]);
    expect(seen).toContain('req-xyz-7');
  });

  it('contacts only the engine', async () => {
    await run(make());
    const host = new URL(stub.url).host;
    expect(stub.requests.length).toBeGreaterThan(0);
    for (const request of stub.requests) {
      expect(['/languages', '/translate', '/spec']).toContain(request.path);
      expect(request.headers['host']).toBe(host);
    }
  });

  // Two different outcomes the README and the runbook describe, pinned apart (D-9): an answer that breaks the protocol
  // is an error that the unit stage retries and, after the failure maximum, marks the unit dead; an answer that
  // arrives but fails the response check is a result with a reason, which the translation stage keeps as source.
  it.each<[string, Reply]>([
    ['no translatedText', { status: 200, json: {} }],
    ['an empty translatedText', { status: 200, json: { translatedText: '' } }],
    ['a blank translatedText', { status: 200, json: { translatedText: '  ' } }],
    ['a translatedText that is not a string', { status: 200, json: { translatedText: 5 } }],
  ])('throws engine_bad_output (it is not an answer_refused result) for %s', async (_name, reply) => {
    stub.on('POST /translate', reply);
    const error = await failure(run(make()));
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe('engine_bad_output');
  });

  it('returns answer_refused with a reason, and does not throw, for an answer that fails the response check', async () => {
    stub.on('POST /translate', { status: 200, json: { translatedText: 'Hello there' } });
    const result = (await run(make(), 'Hello 2')) as unknown as { status?: string; reason?: string; text?: string };
    expect(result.status).toBe('answer_refused');
    expect(typeof result.reason).toBe('string');
    expect(result.text).toBeUndefined();
  });

  it('refuses an empty text before a request is made', async () => {
    const error = await failure(run(make(), ''));
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe('engine_invalid_request');
    expect(stub.count('/translate')).toBe(0);
  });
});
