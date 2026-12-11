import answers from './fixtures/answers.json';
import { createEngineAdapter } from './index';
import { loadDeadlines } from '../../config/src/deadlines/index';
import { startStubEngine } from './testing/stub-engine';

const base = loadDeadlines({ ENGINE_TIMEOUT_S: '1' }).base;
const args = {
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};

describe('the lines the engine answered with a list of language names are refused and an ordinary translation is not', () => {
  let stub: Awaited<ReturnType<typeof startStubEngine>> | undefined;
  let adapter: ReturnType<typeof createEngineAdapter> | undefined;
  const languageNames = answers.languages.map(({ name }) => name);

  beforeEach(async () => {
    stub = await startStubEngine();
    adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
  });

  afterEach(async () => {
    await stub!.close();
  });

  async function translate(
    text: string,
    answer: string,
    format: 'text' | 'html' = 'text',
  ) {
    stub!.on('POST /translate', {
      status: 200,
      json: { translatedText: answer },
    });
    return adapter!.translate(
      { text, format, source: 'en', target: 'uk', requestId: 'r1' },
      new AbortController().signal,
    );
  }

  function refused(result: unknown): asserts result is Record<string, unknown> {
    expect(result).toBeDefined();
    const value = result as Record<string, unknown>;
    expect(value.status).toBe('answer_refused');
    expect('text' in value).toBe(false);
    expect(typeof value.reason).toBe('string');
  }

  for (const line of answers.garbageLines) {
    it(`refuses the language list for ${line}`, async () => {
      const result = await translate(line, answers.garbageAnswer);
      refused(result);
      expect(result.reason).toBe('language_name_list');
      expect(stub!.count('/translate')).toBe(1);
    });
  }

  for (const line of answers.garbageLines) {
    it(`refuses a reordered language list for ${line}`, async () => {
      const result = await translate(line, answers.garbageAnswerReordered);
      refused(result);
      expect(result.reason).toBe('language_name_list');
    });
  }

  it('refuses a list containing only some language names', async () => {
    const answer = languageNames.slice(0, 8).reverse().join(', ');
    const result = await translate(answers.garbageLines[0], answer);
    refused(result);
    expect(result.reason).toBe('language_name_list');
  });

  it('does not refuse one language name for a source without tokens', async () => {
    const result = await translate(answers.plainSource, 'English');
    expect(result.text).toBe('English');
    expect((result as { status?: string }).status).not.toBe('answer_refused');
  });

  it('reads language names from the engine', async () => {
    stub!.setLanguages([
      { code: 'en', name: 'Alpha', targets: ['uk'] },
      { code: 'uk', name: 'Beta', targets: ['en'] },
      { code: 'de', name: 'Gamma', targets: ['en'] },
      { code: 'fr', name: 'Delta', targets: ['en'] },
      { code: 'es', name: 'Epsilon', targets: ['en'] },
    ]);
    const result = await translate(answers.plainSource, 'Delta, Alpha, Epsilon, Gamma, Beta');
    refused(result);
    expect(result.reason).toBe('language_name_list');
  });

  it('does not refuse an ordinary translation', async () => {
    const result = await translate(answers.ordinaryLine, answers.ordinaryAnswer);
    expect(result.text).toBe(answers.ordinaryAnswer);
    expect(typeof result.engineVersion).toBe('string');
    expect((result as { status?: string }).status).not.toBe('answer_refused');
  });

  const missingTokenCases = [
    ['Version 2 costs 512 MB', answers.answerWithoutTokens],
    ['Write to noam@google.com', answers.answerWithoutTokens],
    ['See https://example.org/a for details', answers.answerWithoutTokens],
    ['{v1} Hello', answers.answerWithoutTokens],
  ];

  for (const [source, answer] of missingTokenCases) {
    it(`refuses an answer missing shared tokens from ${source}`, async () => {
      const result = await translate(source, answer);
      refused(result);
      expect(result.reason).toBe('shared_tokens_missing');
      expect(stub!.count('/translate')).toBe(1);
    });
  }

  const sharedTokenCases = [
    ['Version 2 costs 512 MB', 'x 512 y'],
    ['Write to noam@google.com', 'x noam@google.com'],
    ['{v1} Hello', 'x {v1}'],
    ['Call 5 or 6', 'x 6'],
  ];

  for (const [source, answer] of sharedTokenCases) {
    it(`accepts an answer sharing a token with ${source}`, async () => {
      const result = await translate(source, answer);
      expect(typeof result.text).toBe('string');
      expect((result as { status?: string }).status).not.toBe('answer_refused');
    });
  }

  it('does not refuse a plain source with its translation', async () => {
    const result = await translate(answers.plainSource, answers.plainAnswer);
    expect(result.text).toBe(answers.plainAnswer);
    expect((result as { status?: string }).status).not.toBe('answer_refused');
  });

  it('does not refuse a plain source with a short answer', async () => {
    const result = await translate('Hello', 'x');
    expect(result.text).toBe('x');
    expect((result as { status?: string }).status).not.toBe('answer_refused');
  });

  it('stores no translation text or language names in a refusal', async () => {
    const result = await translate(answers.garbageLines[0], answers.garbageAnswer);
    refused(result);
    const serialized = JSON.stringify(result);
    for (const name of languageNames) {
      expect(serialized).not.toContain(name);
    }
    for (const key of ['text', 'translatedText', 'translation']) {
      expect(result).not.toHaveProperty(key);
    }
  });

  it('checks shared tokens for HTML translations too', async () => {
    const result = await translate('<p>{v1} costs 3</p>', answers.answerWithoutTokens, 'html');
    refused(result);
    expect(result.reason).toBe('shared_tokens_missing');
  });
});
