import { startThresholds } from '@document-translator/accepted-translation';
import { checkAnswer } from './answer-check';
import { translateBySentence } from './sentences';

const UK = (...codes: number[]): string => String.fromCodePoint(...codes);
const word = UK(0x440, 0x43e, 0x431, 0x43e, 0x442, 0x430); // a Ukrainian word, short enough to keep the length ratio of the sentences below
const languages = { source: 'en', target: 'uk' };
const check = (source: string, answer: string) => checkAnswer(languages, source, answer);

beforeAll(() => {
  startThresholds({ LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2' });
});

/** Runs the sentence path with one scripted answer per sentence and the one answer check, as the bridge wires it. */
async function bySentence(text: string, answers: Record<string, string>) {
  return translateBySentence({
    text, language: 'en', signal: new AbortController().signal,
    translateOne: async (sentence) => answers[sentence] ?? null,
    accept: (source, answer) => check(source, answer).ok,
  });
}

describe('one number rule for a sentence and for the whole string', () => {
  const first = 'We measured 100,000 jobs in 3.5 days with workers.';
  const second = 'The delay stayed below 4.5 seconds for most runs.';
  const firstAnswer = `${word} 100 000 ${word} 3,5 ${word} ${word} ${word}.`;
  const secondAnswer = `${word} ${word} ${word} 4,5 ${word} ${word} ${word} ${word}.`;
  const whole = `${first} ${second}`;

  it('treats a number in the convention of the target language the same way in both', () => {
    expect(check(first, firstAnswer)).toEqual({ ok: true });
    expect(check(whole, `${firstAnswer} ${secondAnswer}`)).toEqual({ ok: true });
  });

  it('refuses a really changed number with the same reason in both', () => {
    const wrong = `${word} 100 000 ${word} 3,6 ${word} ${word} ${word}.`;
    const a = check(first, wrong);
    const b = check(whole, `${wrong} ${secondAnswer}`);
    expect(a).toEqual({ ok: false, reason: 'numbers_changed' });
    expect(b).toEqual(a);
  });

  it('keeps the sentence in the result exactly when the whole check would accept it', async () => {
    const accepted = await bySentence(whole, { [first]: firstAnswer, [second]: secondAnswer });
    expect(accepted.text).toBe(`${firstAnswer} ${secondAnswer}`);
    expect(accepted.kept).toEqual([]);
    const wrong = `${word} 100 000 ${word} 3,6 ${word} ${word} ${word}.`;
    const refused = await bySentence(whole, { [first]: wrong, [second]: secondAnswer });
    expect(refused.text).toBe(`${first} ${secondAnswer}`);
    expect(refused.kept).toEqual([first]);
  });
});

describe('an answer with a wrong placeholder or a lost protected span', () => {
  const source = `The mean delay is {v1} where L is the mean length of the queue.`;

  it('is refused when the placeholder is dropped, doubled, renamed or invented', () => {
    expect(check(source, `${word} ${word} ${word} ${word} ${word} ${word} ${word} ${word}.`)).toEqual({ ok: false, reason: expect.any(String) });
    expect(check(source, `${word} {v1} {v1} ${word} L ${word} ${word} ${word}.`).ok).toBe(false);
    expect(check(source, `${word} {v2} ${word} L ${word} ${word} ${word} ${word}.`).ok).toBe(false);
    expect(check('The queue is long enough for all of the workers.', `${word} {v1} ${word} ${word} ${word} ${word} ${word}.`).ok).toBe(false);
    expect(check(source, `${word} {v1} ${word} L ${word} ${word} ${word} ${word}.`).ok).toBe(true);
  });

  it('keeps the source sentence when the engine drops a formula of the text', async () => {
    // The PDF engine hides a formula behind a placeholder; the answer that lost it is the scrambled formula of the live run.
    const formula = 'The mean delay is {v1} where L is the mean length of the queue.';
    const other = 'Workers take a long time per job on average here.';
    const scrambled = `${word} ${word} - = ${word} W L ${word} ${word} ${word}.`;
    const result = await bySentence(`${formula} ${other}`, { [formula]: scrambled, [other]: `${word} ${word} ${word} ${word} ${word} ${word} ${word} ${word}.` });
    expect(result.text.startsWith(formula)).toBe(true);
    expect(result.kept).toEqual([formula]);
  });

  it('does not see the order of the tokens: a formula with all its parts in another order passes (known limit of the check)', () => {
    const formula = 'The mean delay is W = L / l where L is the mean length of the queue.';
    expect(check(formula, `${word} ${word} - = / ${word} W L ${word} ${word} ${word} l.`).ok).toBe(true);
  });

  it('keeps a sentence whose answer has a placeholder in a sentence that has none', async () => {
    const plain = 'Workers take a long time per job on average here.';
    const other = 'The queue holds jobs until a worker is free again.';
    const result = await bySentence(`${plain} ${other}`, { [plain]: `${word} {v1} ${word} ${word} ${word} ${word} ${word}.`, [other]: `${word} ${word} ${word} ${word} ${word} ${word} ${word} ${word}.` });
    expect(result.text.startsWith(plain)).toBe(true);
    expect(result.kept).toEqual([plain]);
  });
});
