import { acceptTranslation, startThresholds } from '@document-translator/accepted-translation';
import { Budget, engineLimits, withSlot } from './repair';

const UK = (...codes: number[]): string => String.fromCodePoint(...codes);

beforeAll(() => {
  startThresholds({ LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2' });
});

const verdict = (source: string, text: string) =>
  acceptTranslation({ block: { id: 'b', text: source, protectedSpans: [], translatable: true }, language: 'uk', sourceLanguage: 'en', text });

// One rule for a whole string and for a sentence of it: the same function, the same numbers rule.
describe('the answer check on a whole string and on a sentence of it', () => {
  const word = UK(0x43f, 0x440, 0x430, 0x446, 0x456, 0x432, 0x43d, 0x438, 0x43a, 0x438); // a Ukrainian word
  const sentence = 'We measured 100,000 jobs in 3.5 days with workers.';
  const whole = `Workers take 10 minutes per job on average. ${sentence}`;

  it('accepts another number format for the sentence and for the whole string alike', () => {
    const sentenceAnswer = `${word} 100 000 ${word} 3,5 ${word} ${word} ${word}.`;
    const wholeAnswer = `${word} 10 ${word} ${word} ${word} ${word}. ${sentenceAnswer}`;
    expect(verdict(sentence, sentenceAnswer).ok).toBe(true);
    expect(verdict(whole, wholeAnswer).ok).toBe(true);
  });

  it('refuses a whole string whose number is really missing, with the same reason for a sentence', () => {
    const wholeMissing = `${word} ${word} ${word} ${word}. ${word} 100 000 ${word} 3,5 ${word} ${word} ${word}.`;
    const sentenceMissing = `${word} 100 000 ${word} ${word} ${word} ${word}.`;
    const a = verdict(whole, wholeMissing);
    const b = verdict(sentence, sentenceMissing);
    expect(a.ok).toBe(false);
    expect(b.ok).toBe(false);
    expect((a as { reason: string }).reason).toBe('numbers_changed');
    expect((b as { reason: string }).reason).toBe('numbers_changed');
  });
});

describe('the limit on engine calls of the sentence path', () => {
  it('is two calls at once', () => {
    expect(engineLimits.parallel).toBe(2);
  });

  it('lets two calls run at once and queues the rest', async () => {
    const slots = new Budget({ runBudgetMs: 0, stringBudgetMs: 0, pathBudgetMs: 0, parallel: 2 });
    let running = 0;
    let peak = 0;
    const signal = new AbortController().signal;
    await Promise.all(Array.from({ length: 8 }, () => withSlot(slots, signal, async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 10));
      running -= 1;
    })));
    expect(peak).toBe(2);
  });

  it('gives the slot back when a call fails, and stops waiting when the signal stops', async () => {
    const slots = new Budget({ runBudgetMs: 0, stringBudgetMs: 0, pathBudgetMs: 0, parallel: 1 });
    const signal = new AbortController().signal;
    await expect(withSlot(slots, signal, async () => { throw new Error('x'); })).rejects.toThrow('x');
    await expect(withSlot(slots, signal, async () => 'ok')).resolves.toBe('ok');
    const stop = new AbortController();
    const held = withSlot(slots, signal, () => new Promise((resolve) => setTimeout(resolve, 100)));
    const waiting = withSlot(slots, stop.signal, async () => 'never');
    stop.abort(new Error('stopped'));
    await expect(waiting).rejects.toThrow('stopped');
    await held;
  });
});
