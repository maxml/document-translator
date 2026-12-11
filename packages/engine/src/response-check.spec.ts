import answers from './fixtures/answers.json';
import { loadDeadlines } from '../../config/src/deadlines/index';
import { createEngineAdapter } from './index';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine } from './testing/stub-engine';
import type { StubEngine } from './testing/stub-engine';

const base = loadDeadlines({ ENGINE_TIMEOUT_S: '1' }).base;
const args = {
  imageDigest: DEFAULT_DIGEST,
  modelsChecksum: DEFAULT_MODELS_CHECKSUM,
  timeoutMs: Math.round(base.ENGINE_TIMEOUT_S * 1000),
  retries: base.ENGINE_RETRIES,
};

const S1 = 'Noam Shazeer{v1}Google Brain noam@google.com';
const S2 = 'Jakob Uszkoreit{v1}Google Research usz@google.com';
const S3 = 'Google Research llion@google.com';
const S5 = 'The cat sat on the mat';
const PLAIN = 'plain words only here';
const LIST = 'language_name_list';
const SHARED = 'shared_tokens_missing';

type Loose = Record<string, unknown>;

const permutations = (xs: string[]): string[][] =>
  xs.length <= 1
    ? [xs]
    : xs.flatMap((x, i) =>
        permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]),
      );

describe('the lines the engine answered with a list of language names are refused and an ordinary translation is not', () => {
  let stub: StubEngine;
  let adapter: ReturnType<typeof createEngineAdapter>;

  beforeEach(async () => {
    stub = await startStubEngine();
    adapter = createEngineAdapter({ baseUrl: stub.url, ...args });
  });

  afterEach(async () => {
    await stub.close();
  });

  const play = async (
    text: string,
    answer: string,
    target = 'uk',
    format: 'text' | 'html' = 'text',
  ): Promise<Loose> => {
    stub.on('POST /translate', { status: 200, json: { translatedText: answer } });
    const result = await adapter.translate(
      { text, format, source: 'en', target, requestId: 'r1' },
      new AbortController().signal,
    );
    return result as unknown as Loose;
  };

  const refused = (result: Loose): void => {
    expect(result.status).toBe('answer_refused');
    expect('text' in result).toBe(false);
    expect(typeof result.reason).toBe('string');
  };

  const accepted = (result: Loose, text: string): void => {
    expect(result.status).not.toBe('answer_refused');
    expect(result.text).toBe(text);
  };

  it('recording precondition: three garbage answers for uk on the first three sources', () => {
    const garbage = answers.translations.filter((t) => t.answer.startsWith('English, '));
    const firstThree = [...new Set(answers.translations.map((t) => t.source))].slice(0, 3);
    expect(garbage).toHaveLength(3);
    expect(garbage.every((t) => t.target === 'uk')).toBe(true);
    expect(garbage.map((t) => t.source)).toEqual(firstThree);
    expect([...firstThree].sort()).toEqual([S1, S2, S3].sort());
  });

  it.each(answers.translations)('recorded answer %#', async (entry) => {
    const result = await play(entry.source, entry.answer, entry.target);
    if (entry.answer.startsWith('English, ')) {
      refused(result);
      expect([LIST, SHARED]).toContain(result.reason);
      expect(stub.count('/translate')).toBe(1);
    } else {
      accepted(result, entry.answer);
    }
  });

  it('reads the names from the engine languages', async () => {
    stub.setLanguages(answers.languages);
    const result = await play(S5, 'Ukrainian, English, German');
    refused(result);
    expect(result.reason).toBe(LIST);
  });

  it('refuses every permutation of the three names', async () => {
    stub.setLanguages(answers.languages);
    const all = permutations(answers.languages.map((l) => l.name));
    expect(all).toHaveLength(6);
    for (const names of all) {
      const result = await play(S5, names.join(', '));
      refused(result);
      expect(result.reason).toBe(LIST);
    }
  });

  it('does not treat a single language name as a list', async () => {
    accepted(await play(S5, 'English'), 'English');
  });

  it('uses the names of this engine, not a built-in set', async () => {
    stub.setLanguages([
      { code: 'en', name: 'Alpha', targets: ['uk'] },
      { code: 'uk', name: 'Beta', targets: ['en'] },
      { code: 'de', name: 'Gamma', targets: ['en'] },
    ]);
    const result = await play(S5, 'Gamma, Alpha, Beta');
    refused(result);
    expect(result.reason).toBe(LIST);
  });

  it('accepts the same answer when those are not the engine names', async () => {
    const result = await play(S5, 'Gamma, Alpha, Beta');
    accepted(result, 'Gamma, Alpha, Beta');
  });

  it('reports language_name_list when both rules would refuse', async () => {
    stub.setLanguages(answers.languages);
    const result = await play(S1, 'English, German, Ukrainian');
    refused(result);
    expect(result.reason).toBe(LIST);
  });

  it.each([
    'Version 2 costs 512 MB',
    'Write to noam@google.com',
    'See https://example.org/a for details',
    '{v1} Hello',
  ])('refuses %j when the answer shares no token', async (source) => {
    const result = await play(source, PLAIN);
    refused(result);
    expect(result.reason).toBe(SHARED);
    expect(stub.count('/translate')).toBe(1);
  });

  it.each([
    ['Version 2 costs 512 MB', 'x 512 y'],
    ['Write to noam@google.com', 'x noam@google.com'],
    ['{v1} Hello', 'x {v1}'],
    ['Call 5 or 6', 'x 6'],
  ])('accepts %j when the answer keeps a token', async (source, answer) => {
    accepted(await play(source, answer), answer);
    expect(stub.count('/translate')).toBe(1);
  });

  it('never applies the shared token rule to a source without tokens', async () => {
    accepted(await play(S5, 'any words'), 'any words');
    accepted(await play('Hello', 'x'), 'x');
  });

  it('stores nothing in a refusal that could be taken for a translation', async () => {
    const results = [await play(S5, 'Ukrainian, English, German'), await play(S1, PLAIN)];
    for (const result of results) {
      refused(result);
      const json = JSON.stringify(result);
      for (const name of ['English', 'German', 'Ukrainian']) {
        expect(json).not.toContain(name);
      }
      for (const key of ['text', 'translatedText', 'translation']) {
        expect(key in result).toBe(false);
      }
    }
  });

  it('applies the shared token rule to html format', async () => {
    const result = await play('<p>{v1} costs 3</p>', PLAIN, 'uk', 'html');
    refused(result);
    expect(result.reason).toBe(SHARED);
    expect(stub.count('/translate')).toBe(1);
  });
});
