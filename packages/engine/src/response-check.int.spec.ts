import { loadDeadlines } from '../../config/src/deadlines/index';
import answers from './fixtures/answers.json';
import { createEngineAdapter } from './index';
import { startRealEngine } from './testing/real-engine';

type Engine = Awaited<ReturnType<typeof startRealEngine>>;

const base = loadDeadlines({}).base;
const args = {
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};
const emailPattern = /[\w.]+@[\w.]+/;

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
    return createEngineAdapter({ baseUrl: engine.url, ...args });
  };

  it('the three lines the engine answered with a list of language names are refused and an ordinary translation is not', async () => {
    const adapter = makeAdapter();
    const signal = new AbortController().signal;
    const names = (await adapter.languages(signal)).map((language) => language.name);
    for (const [index, line] of answers.garbageLines.entries()) {
      const result = await adapter.translate(
        { text: line, format: 'text', source: 'en', target: 'uk', requestId: `garbage-${index}` },
        signal,
      );
      if (!('text' in result)) {
        expect(result.status).toBe('answer_refused');
        expect(typeof result.reason).toBe('string');
        continue;
      }
      const email = emailPattern.exec(line)?.[0];
      expect(email).toBeDefined();
      expect(result.text).toContain(email as string);
      expect(result.text).not.toBe(answers.garbageAnswer);
      const listed = names.filter((name) => result.text.includes(name));
      expect(listed.length).toBeLessThan(3);
    }

    const ordinary = await adapter.translate(
      {
        text: 'The server restarts at 03:30 and sends a report to ops@example.com.',
        format: 'text',
        source: 'en',
        target: 'de',
        requestId: 'ordinary-1',
      },
      signal,
    );
    expect('status' in ordinary ? ordinary.status : undefined).not.toBe('answer_refused');
    expect('text' in ordinary).toBe(true);
    if ('text' in ordinary) expect(ordinary.text).toContain('ops@example.com');
  });
});
