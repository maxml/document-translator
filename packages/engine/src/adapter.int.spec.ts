import { loadDeadlines } from '../../config/src/deadlines/index';
import answers from './fixtures/answers.json';
import { createEngineAdapter, EngineError } from './index';
import { pinnedBaseDigest, startRealEngine } from './testing/real-engine';
import { DEFAULT_MODELS_CHECKSUM } from './testing/stub-engine';

type RealEngine = Awaited<ReturnType<typeof startRealEngine>>;
type Adapter = ReturnType<typeof createEngineAdapter>;
type Outcome = Awaited<ReturnType<Adapter['translate']>>;

const base = loadDeadlines({}).base;
const args = { timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000), retries: base.ENGINE_RETRIES };

function asTranslation(outcome: Outcome) {
  if ('status' in outcome) {
    throw new Error('expected a translation, got a refusal: ' + outcome.reason);
  }
  return outcome;
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('adapter against the real engine', () => {
  let engine: RealEngine | undefined;

  beforeAll(async () => {
    engine = await startRealEngine();
  }, 1_800_000);

  afterAll(async () => {
    await engine?.stop();
  });

  function makeAdapter(): Adapter {
    if (!engine) throw new Error('the real engine is not running');
    return createEngineAdapter({
      baseUrl: engine.url,
      imageDigest: pinnedBaseDigest(),
      modelsChecksum: DEFAULT_MODELS_CHECKSUM,
      ...args,
    });
  }

  it('a translation returns the engine version, and the same digest, models and input gave the same output in this run', async () => {
    const adapter = makeAdapter();
    const input = 'Good morning, the build takes 2 minutes.';
    const digest = pinnedBaseDigest();
    const results = [];
    for (let i = 0; i < 3; i += 1) {
      const outcome = await adapter.translate(
        { text: input, format: 'text', source: 'en', target: 'uk', requestId: 'req-1' },
        new AbortController().signal,
      );
      expect('status' in outcome).toBe(false);
      results.push(asTranslation(outcome));
    }
    for (const r of results) {
      expect(Object.keys(r).sort()).toEqual(['billedChars', 'engineId', 'engineVersion', 'text']);
      expect(r.engineId).toBe('libretranslate');
      expect(r.billedChars).toBe(input.length);
      expect(r.text.length).toBeGreaterThan(0);
      expect(r.text).not.toBe(input);
      expect(r.engineVersion).toContain(digest);
      expect(r.engineVersion).toMatch(/sha256:[0-9a-f]{64}/);
      // The engine software version is read from the running engine (GET /spec), not configured.
      expect(r.engineVersion).toContain(answers.recordedFrom.specVersion);
      expect(r.engineVersion.length).toBeGreaterThan(digest.length + answers.recordedFrom.specVersion.length);
    }
    // Equality holds for the three runs made here; it is no proof of determinism in general.
    expect({ text: results[1]?.text, v: results[1]?.engineVersion }).toEqual({
      text: results[0]?.text,
      v: results[0]?.engineVersion,
    });
    expect({ text: results[2]?.text, v: results[2]?.engineVersion }).toEqual({
      text: results[0]?.text,
      v: results[0]?.engineVersion,
    });
  });

  it('keeps html tags when the format is html', async () => {
    const outcome = await makeAdapter().translate(
      { text: '<p>Hello <b>world</b></p>', format: 'html', source: 'en', target: 'de', requestId: 'req-2' },
      new AbortController().signal,
    );
    const result = asTranslation(outcome);
    expect(result.text).toContain('<p>');
    expect(result.text).toContain('</p>');
  });

  it('lists en, uk and de with en targets including uk and de', async () => {
    const list = await makeAdapter().languages(new AbortController().signal);
    const codes = list.map((l) => l.code);
    expect(codes).toEqual(expect.arrayContaining(['en', 'uk', 'de']));
    expect(list.find((l) => l.code === 'en')?.targets).toEqual(expect.arrayContaining(['uk', 'de']));
  });

  it('refuses a pair the engine does not have before translation', async () => {
    const error = await rejection(
      makeAdapter().translate(
        { text: 'Hello', format: 'text', source: 'en', target: 'xx', requestId: 'req-3' },
        new AbortController().signal,
      ),
    );
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe('unsupported_language_pair');
  });

  it('stays up after refusals and still translates', async () => {
    const outcome = await makeAdapter().translate(
      { text: 'Hello', format: 'text', source: 'en', target: 'uk', requestId: 'req-4' },
      new AbortController().signal,
    );
    expect(asTranslation(outcome).text.length).toBeGreaterThan(0);
  });

  it('ends with code aborted when the signal is aborted after the call started', async () => {
    const controller = new AbortController();
    const pending = rejection(
      makeAdapter().translate(
        { text: 'Hello world. '.repeat(400), format: 'text', source: 'en', target: 'uk', requestId: 'req-5' },
        controller.signal,
      ),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    const abortedAt = Date.now();
    controller.abort();
    const error = await pending;
    expect(Date.now() - abortedAt).toBeLessThan(1000);
    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).code).toBe('aborted');
  });
});
