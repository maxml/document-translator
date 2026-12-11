import { pinnedBaseDigest, startRealEngine } from './testing/real-engine';
import { DEFAULT_MODELS_CHECKSUM } from './testing/stub-engine';
import { loadDeadlines } from '../../config/src/deadlines/index';
import { createEngineAdapter } from './index';
import { MIN_DETECT_LENGTH } from './index';

const base = loadDeadlines({}).base;
const args = {
  imageDigest: pinnedBaseDigest(),
  modelsChecksum: DEFAULT_MODELS_CHECKSUM,
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};

let engine: Awaited<ReturnType<typeof startRealEngine>> | undefined;

beforeAll(async () => {
  engine = await startRealEngine();
}, 1_800_000);
afterAll(async () => {
  await engine?.stop();
});

describe('engine language detection', () => {
  it('detection returns a listed language with a confidence or undetermined', async () => {
    const adapter = createEngineAdapter({ baseUrl: engine!.url, ...args });
    const signal = new AbortController().signal;
    const listed = (await adapter.languages(signal)).map((language) => language.code);
    const ukrainian =
      '\u0423\u043A\u0440\u0430\u0457\u043D\u0441\u044C\u043A\u0430 ' +
      '\u043C\u043E\u0432\u0430 \u0437\u0432\u0443\u0447\u0438\u0442\u044C ' +
      '\u0443 \u0446\u044C\u043E\u043C\u0443 \u0434\u043E\u0432\u0433\u043E\u043C\u0443 ' +
      '\u0442\u0435\u043A\u0441\u0442\u0456, \u0434\u0435 \u043B\u044E\u0434\u0438 ' +
      '\u0447\u0438\u0442\u0430\u044E\u0442\u044C \u043A\u043D\u0438\u0436\u043A\u0438 ' +
      '\u0442\u0430 \u043E\u0431\u0433\u043E\u0432\u043E\u0440\u044E\u0442\u044C ' +
      '\u043D\u043E\u0432\u0438\u043D\u0438.';
    const samples: Array<[string, string]> = [
      [
        'People around the world use language technology every day to communicate, learn, and share ideas. ' +
          'This paragraph gives the detector enough natural English text to identify the language reliably. ' +
          'It also describes how clear writing helps people understand one another.',
        'en',
      ],
      [
        'Viele Menschen nutzen heute digitale Werkzeuge, um miteinander zu kommunizieren und neue Dinge zu lernen. ' +
          'Dieser Absatz enthaelt genuegend natuerliche deutsche Saetze, damit das System die Sprache erkennen kann. ' +
          'Klare Informationen helfen allen, gute Entscheidungen zu treffen.',
        'de',
      ],
      [ukrainian.repeat(2), 'uk'],
    ];

    for (const [text, code] of samples) {
      const result = await adapter.detect(text, signal);
      expect(result.status).toBe('detected');
      if (result.status === 'detected') {
        expect(listed).toContain(result.language);
        expect(result.language).toBe(code);
        expect(Number.isFinite(result.confidence)).toBe(true);
        expect(result.confidence).toBeGreaterThanOrEqual(0);
        expect(result.confidence).toBeLessThanOrEqual(100);
      }
    }
  });

  it('returns undetermined for text shorter than the minimum', async () => {
    const adapter = createEngineAdapter({ baseUrl: engine!.url, ...args });
    const signal = new AbortController().signal;
    expect(await adapter.detect('x'.repeat(MIN_DETECT_LENGTH - 1), signal)).toEqual({
      status: 'undetermined',
    });
  });

  it('returns undetermined for empty text', async () => {
    const adapter = createEngineAdapter({ baseUrl: engine!.url, ...args });
    const signal = new AbortController().signal;
    expect(await adapter.detect('', signal)).toEqual({ status: 'undetermined' });
  });
});
