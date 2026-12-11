import { loadDeadlines } from '../../config/src/deadlines/index';
import answers from './fixtures/answers.json';
import { createEngineAdapter } from './index';
import { pinnedBaseDigest, startRealEngine } from './testing/real-engine';
import { DEFAULT_MODELS_CHECKSUM } from './testing/stub-engine';

type Engine = Awaited<ReturnType<typeof startRealEngine>>;

const base = loadDeadlines({}).base;
const args = {
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};
// The recording (fixtures/record.mjs) holds the answers of the pinned engine to the three lines on which it
// answered with a list of language names: they start with this text.
const GARBAGE_START = 'English, ';

describe('engine response check', () => {
  let engine: Engine | undefined;

  beforeAll(async () => {
    engine = await startRealEngine();
  }, 1_800_000);

  afterAll(async () => {
    await engine?.stop();
  });

  const makeAdapter = () => {
    if (!engine) throw new Error('the engine is not running');
    return createEngineAdapter({
      baseUrl: engine.url,
      imageDigest: pinnedBaseDigest(),
      modelsChecksum: DEFAULT_MODELS_CHECKSUM,
      ...args,
    });
  };

  it('the three lines the engine answered with a list of language names are refused and an ordinary translation is not', async () => {
    const adapter = makeAdapter();
    const signal = new AbortController().signal;
    const recordedGarbage = answers.translations.filter((t) => t.answer.startsWith(GARBAGE_START));
    expect(recordedGarbage).toHaveLength(3);
    for (const [index, recorded] of recordedGarbage.entries()) {
      const result = await adapter.translate(
        { text: recorded.source, format: 'text', source: 'en', target: recorded.target, requestId: `g-${index}` },
        signal,
      );
      if ('text' in result) {
        // The live engine answered correctly this time: the answer must still keep the address or the placeholder.
        expect(result.text).not.toMatch(/^English, /);
        expect(result.text).toMatch(/noam@google\.com|usz@google\.com|llion@google\.com|\{v1\}/);
      } else {
        expect(result.status).toBe('answer_refused');
        expect(typeof result.reason).toBe('string');
      }
    }

    const ordinary = answers.translations.filter((t) => !t.answer.startsWith(GARBAGE_START));
    expect(ordinary.length).toBeGreaterThan(0);
    for (const recorded of ordinary) {
      const result = await adapter.translate(
        { text: recorded.source, format: 'text', source: 'en', target: recorded.target, requestId: 'ok' },
        signal,
      );
      expect('status' in result).toBe(false);
      expect('text' in result).toBe(true);
    }
  });
});
