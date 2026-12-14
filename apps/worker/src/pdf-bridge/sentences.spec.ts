import { MAX_PARALLEL, MAX_SENTENCES, splitSentences, translateBySentence } from './sentences';
import type { SentenceDeps } from './sentences';

/** A small deterministic generator, so a failing text can be reproduced from its seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const PIECES = [
  'The queue holds jobs.', 'It is 4.5 seconds.', 'Use e.g. a pen.', 'Dr. Smith came.', 'Mail a.b@example.org now.',
  'See https://example.org/a.b/c?d=1.5 today.', 'Wait', '...', '!', '?', ' ', '  ', '\n', '\n\n', '\t', '\u8fd9\u662f\u4e00\u4e2a\u53e5\u5b50。', '\u53e6\u4e00\u4e2a\u53e5\u5b50！',
  '\u0426\u0435 \u0434\u0443\u0436\u0435 \u0434\u043e\u0431\u0440\u0435. ', 'i.e. this', '{v1}', 'Total {v2} and {v3}.', '"Quoted." ', '(see Fig. 2) ', 'W = L / l', '1,250,000', ' ', '😀', 'e\u0301',
  'No. 5 is late.', 'a', '.', ' . ',
];

function generate(seed: number): string {
  const r = rng(seed);
  const n = 1 + Math.floor(r() * 12);
  let text = '';
  for (let i = 0; i < n; i++) text += PIECES[Math.floor(r() * PIECES.length)]!;
  return text;
}

const accepting = (): SentenceDeps['accept'] => () => true;
const upper = async (s: string): Promise<string> => `T(${s})`;

function deps(over: Partial<SentenceDeps> = {}): SentenceDeps {
  return { text: 'First sentence here. Second sentence here.', language: 'en', translateOne: upper, accept: accepting(), signal: new AbortController().signal, ...over };
}

describe('splitSentences (property 1: the parts give the text back byte for byte)', () => {
  it('joins back to the text for 3000 generated texts', () => {
    for (let seed = 1; seed <= 3000; seed++) {
      const text = generate(seed);
      expect(splitSentences(text, 'en').join('')).toBe(text);
    }
  });

  it.each([
    '',
    ' ',
    '\n\n',
    'no spaces.at.all.really.here',
    '\u8fd9\u662f\u4e00\u4e2a\u53e5\u5b50。\u8fd9\u662f\u53e6\u4e00\u4e2a\u53e5\u5b50！\u8fd8\u6709\u5417？',
    'Use it, e.g. a pen. Dr. Smith, i.e. the doctor, came.',
    'It is 4.5 now. Pay 1,250,000.50 units.',
    'Mail a.b@example.org. See https://example.org/a.b. Next.',
    'Line one\nLine two\r\nLine three.  Four.\t\tFive.',
  ])('joins back: %j', (text) => {
    expect(splitSentences(text, 'en').join('')).toBe(text);
  });

  it('does not cut after abbreviations, decimals, e-mails and URLs', () => {
    expect(splitSentences('Use it, e.g. a pen. Dr. Smith came. It is 4.5 now.', 'en')).toEqual(['Use it, e.g. a pen. ', 'Dr. Smith came. ', 'It is 4.5 now.']);
    expect(splitSentences('Mail a.b@example.org or see http://x.org/a.b. Next one.', 'en')).toEqual(['Mail a.b@example.org or see http://x.org/a.b. ', 'Next one.']);
  });

  it('cuts CJK text after its full stops', () => {
    expect(splitSentences('\u8fd9\u662f\u4e00\u4e2a\u53e5\u5b50。\u8fd9\u662f\u53e6\u4e00\u4e2a。', 'zh')).toEqual(['\u8fd9\u662f\u4e00\u4e2a\u53e5\u5b50。', '\u8fd9\u662f\u53e6\u4e00\u4e2a。']);
  });

  it('accepts an unknown language tag', () => {
    expect(splitSentences('One. Two.', 'not a tag!!').join('')).toBe('One. Two.');
  });

  it('property 3: never cuts inside a placeholder, and keeps placeholder counts', () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const text = generate(seed);
      const parts = splitSentences(text, 'en');
      for (const part of parts) {
        expect(part.split('{').length - 1).toBe(part.split('}').length - 1);
      }
      expect(parts.join('').match(/\{v\d+\}/g) ?? []).toEqual(text.match(/\{v\d+\}/g) ?? []);
    }
    // A cut can never fall between the braces, whatever the text around them.
    expect(splitSentences('Costs {v1}. And {v2}. Done.', 'en').join('')).toBe('Costs {v1}. And {v2}. Done.');
  });
});

describe('translateBySentence', () => {
  it('translates every sentence and keeps the spacing between them', async () => {
    const out = await translateBySentence(deps({ text: 'First sentence here.  Second sentence here.\nThird one is here.' }));
    expect(out.text).toBe('T(First sentence here.)  T(Second sentence here.)\nT(Third one is here.)');
    expect(out).toMatchObject({ total: 3, kept: [] });
  });

  it('property 2: no answer enters the result without accept against its own sentence', async () => {
    const seen: Array<[string, string]> = [];
    const out = await translateBySentence(
      deps({
        text: 'Alpha beta gamma. Delta epsilon zeta. Eta theta iota.',
        accept: (source, answer) => {
          seen.push([source, answer]);
          return source !== 'Delta epsilon zeta.' || answer === 'never';
        },
      }),
    );
    expect(out.text).toBe('T(Alpha beta gamma.) Delta epsilon zeta. T(Eta theta iota.)');
    expect(out.kept).toEqual(['Delta epsilon zeta.']);
    expect(seen).toContainEqual(['Alpha beta gamma.', 'T(Alpha beta gamma.)']);
    expect(seen).toContainEqual(['Delta epsilon zeta.', 'T(Delta epsilon zeta.)']);
  });

  it('property 2: the joined result is checked once more against the whole source, and a failure returns the source', async () => {
    const text = 'Alpha beta gamma. Delta epsilon zeta.';
    const whole: Array<[string, string]> = [];
    const out = await translateBySentence(
      deps({
        text,
        accept: (source, answer) => {
          if (source === text) {
            whole.push([source, answer]);
            return false;
          }
          return true;
        },
      }),
    );
    expect(whole).toEqual([[text, 'T(Alpha beta gamma.) T(Delta epsilon zeta.)']]);
    expect(out).toEqual({ text, total: 2, kept: ['Alpha beta gamma.', 'Delta epsilon zeta.'] });
  });

  it('property 2: the whole-text check is not asked when nothing was translated', async () => {
    const accept = jest.fn(() => true);
    const out = await translateBySentence(deps({ text: 'Alpha beta gamma. Delta epsilon zeta.', translateOne: async () => null, accept }));
    expect(out.text).toBe('Alpha beta gamma. Delta epsilon zeta.');
    expect(accept).not.toHaveBeenCalled();
  });

  it('property 3: an answer that changes the placeholders of its sentence is refused even when accept agrees', async () => {
    const out = await translateBySentence(
      deps({
        text: 'Costs {v1} and {v2} today. Costs {v3} and more.',
        translateOne: async (s) => (s.includes('{v1}') ? 'Costs {v1} today' : 'Kosten {v3} und mehr.'),
      }),
    );
    expect(out.text).toBe('Costs {v1} and {v2} today. Kosten {v3} und mehr.');
    expect(out.kept).toEqual(['Costs {v1} and {v2} today.']);
    expect(out.text.match(/\{v\d+\}/g)?.sort()).toEqual(['{v1}', '{v2}', '{v3}']);
  });

  it('property 4: a refusal, a throw-free null, or an unchanged answer of three words or more keeps the source', async () => {
    const answers: Record<string, string | null> = {
      'Alpha beta gamma.': null,
      'Delta epsilon zeta.': 'Delta epsilon zeta.',
      'Hello there.': 'Hello there.',
      'Good one here.': 'Gut.',
    };
    const out = await translateBySentence(deps({ text: 'Alpha beta gamma. Delta epsilon zeta. Hello there. Good one here.', translateOne: async (s) => answers[s] ?? null }));
    // "Hello there." has two words: an unchanged answer is allowed (a name, a loan word).
    expect(out.text).toBe('Alpha beta gamma. Delta epsilon zeta. Hello there. Gut.');
    expect(out.kept).toEqual(['Alpha beta gamma.', 'Delta epsilon zeta.']);
    expect(out.total).toBe(4);
  });

  it('property 4: an unchanged answer is refused in a language without spaces too', async () => {
    const text = '\u6211\u4eec\u4eca\u5929\u5728\u529e\u516c\u5ba4\u91cc\u8ba8\u8bba\u4e86\u8fd9\u4e2a\u65b0\u7684\u9879\u76ee\u8ba1\u5212。\u4ed6\u4eec\u660e\u5929\u4f1a\u628a\u6700\u7ec8\u7684\u62a5\u544a\u53d1\u7ed9\u6211\u4eec。';
    const out = await translateBySentence(deps({ text, language: 'zh', translateOne: async (s) => s }));
    expect(out.text).toBe(text);
    expect(out.kept).toEqual(['\u6211\u4eec\u4eca\u5929\u5728\u529e\u516c\u5ba4\u91cc\u8ba8\u8bba\u4e86\u8fd9\u4e2a\u65b0\u7684\u9879\u76ee\u8ba1\u5212。', '\u4ed6\u4eec\u660e\u5929\u4f1a\u628a\u6700\u7ec8\u7684\u62a5\u544a\u53d1\u7ed9\u6211\u4eec。']);
  });

  it('property 4: sentences without words to translate are passed through, not sent, not counted as kept', async () => {
    const sent: string[] = [];
    const text = 'The total is large here. 1,250,000. W = L / l.\na.b@example.org.\nhttps://example.org/x.\n{v1}. Next sentence here.';
    const out = await translateBySentence(
      deps({
        text,
        translateOne: async (s) => {
          sent.push(s);
          return `T(${s})`;
        },
      }),
    );
    expect(sent).toEqual(['The total is large here.', 'Next sentence here.']);
    expect(out.text).toBe('T(The total is large here.) 1,250,000. W = L / l.\na.b@example.org.\nhttps://example.org/x.\n{v1}. T(Next sentence here.)');
    expect(out.kept).toEqual([]);
    // A lowercase start never opens a sentence, so the formula, the address and the URL lines form one sentence of no words.
    expect(out.total).toBe(5);
  });

  it('property 5: one sentence makes no engine call', async () => {
    const translateOne = jest.fn(upper);
    const out = await translateBySentence(deps({ text: 'Just one sentence in here.', translateOne }));
    expect(translateOne).not.toHaveBeenCalled();
    expect(out).toEqual({ text: 'Just one sentence in here.', total: 1, kept: ['Just one sentence in here.'] });
    expect(await translateBySentence(deps({ text: '', translateOne }))).toEqual({ text: '', total: 0, kept: [] });
  });

  it('property 6: an engine error is passed on and starts no further call', async () => {
    const calls: string[] = [];
    const text = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} here.`).join(' ');
    const boom = new Error('engine down');
    await expect(
      translateBySentence(
        deps({
          text,
          translateOne: async (s) => {
            calls.push(s);
            if (calls.length === 1) throw boom;
            await new Promise((r) => setTimeout(r, 5));
            return s;
          },
        }),
      ),
    ).rejects.toBe(boom);
    expect(calls.length).toBeLessThanOrEqual(MAX_PARALLEL);
  });

  it('property 6: an aborted signal is passed on, and no call starts after it', async () => {
    const controller = new AbortController();
    let started = 0;
    const text = Array.from({ length: 12 }, (_, i) => `Sentence number ${i} here.`).join(' ');
    const run = translateBySentence(
      deps({
        text,
        signal: controller.signal,
        translateOne: async (s) => {
          started++;
          if (started === 1) controller.abort(new Error('stop'));
          await new Promise((r) => setTimeout(r, 5));
          return `T(${s})`;
        },
      }),
    );
    await expect(run).rejects.toThrow('stop');
    expect(started).toBeLessThanOrEqual(MAX_PARALLEL);
    const after = started;
    await new Promise((r) => setTimeout(r, 30));
    expect(started).toBe(after);
  });

  it('property 6: an already aborted signal makes no call at all', async () => {
    const controller = new AbortController();
    controller.abort();
    const translateOne = jest.fn(upper);
    await expect(translateBySentence(deps({ signal: controller.signal, translateOne }))).rejects.toBeDefined();
    expect(translateOne).not.toHaveBeenCalled();
  });

  it('property 6: a signal aborted while the last answers are in flight gives no half result', async () => {
    const controller = new AbortController();
    await expect(
      translateBySentence(
        deps({
          signal: controller.signal,
          translateOne: async (s) => {
            controller.abort();
            return `T(${s})`;
          },
        }),
      ),
    ).rejects.toBeDefined();
  });

  it('property 6: at most MAX_PARALLEL calls run at once, and the order of the answers does not matter', async () => {
    let running = 0;
    let peak = 0;
    const n = 20;
    const text = Array.from({ length: n }, (_, i) => `Sentence number ${i} here.`).join(' ');
    const out = await translateBySentence(
      deps({
        text,
        translateOne: async (s) => {
          running++;
          peak = Math.max(peak, running);
          const i = Number(/number (\d+)/.exec(s)![1]);
          // The earlier the sentence, the later its answer.
          await new Promise((r) => setTimeout(r, (n - i) * 2));
          running--;
          return `T${i}`;
        },
      }),
    );
    expect(peak).toBe(MAX_PARALLEL);
    expect(out.text).toBe(Array.from({ length: n }, (_, i) => `T${i}`).join(' '));
  });

  it('property 7: above the bound the string is kept whole and no call is made', async () => {
    const translateOne = jest.fn(upper);
    const many = (k: number): string => Array.from({ length: k }, (_, i) => `Sentence number ${i} here.`).join(' ');
    const over = await translateBySentence(deps({ text: many(MAX_SENTENCES + 1), translateOne }));
    expect(translateOne).not.toHaveBeenCalled();
    expect(over.text).toBe(many(MAX_SENTENCES + 1));
    expect(over.total).toBe(MAX_SENTENCES + 1);
    expect(over.kept).toHaveLength(MAX_SENTENCES + 1);
    const at = await translateBySentence(deps({ text: many(MAX_SENTENCES), translateOne }));
    expect(translateOne).toHaveBeenCalledTimes(MAX_SENTENCES);
    expect(at.kept).toEqual([]);
  });

  it('real data: the paragraphs of the short fixture split, round-trip, and keep the good sentences', async () => {
    const paragraphs = [
      'This report lists how the job queue behaved in the last quarter. The queue holds jobs until a worker is free.',
      'The mean delay is W = L / l where L is the mean length of the queue. In 95% of the runs the delay stayed below 4.5 seconds.',
      'Workers take 10 minutes per job on average. The total of 1,250,000 jobs was split into 25 batches of equal size.',
      'The results are stable across all runs. A job that waits longer than t = 30 seconds is counted as late. Table 1 lists the measured delay for each queue length n.',
      'The checkpoints were written at 10-minute intervals and the last 5 were kept. Each run started from an empty queue and a cold cache.',
    ];
    for (const p of paragraphs) {
      expect(splitSentences(p, 'en').join('')).toBe(p);
      expect(splitSentences(p, 'en').length).toBeGreaterThanOrEqual(2);
    }
    // The engine drops the number of one sentence: the check refuses that sentence only.
    const out = await translateBySentence(
      deps({
        text: paragraphs[2]!,
        translateOne: async (s) => (s.startsWith('The total') ? '\u0417\u0430\u0433\u0430\u043b\u043e\u043c \u0437\u0430\u0432\u0434\u0430\u043d\u044c \u0431\u0443\u043b\u043e \u0440\u043e\u0437\u0431\u0438\u0442\u043e \u043d\u0430 \u043f\u0430\u0440\u0442\u0456\u0457 \u0440\u0456\u0432\u043d\u043e\u0433\u043e \u0440\u043e\u0437\u043c\u0456\u0440\u0443.' : '\u041f\u0440\u0430\u0446\u0456\u0432\u043d\u0438\u043a\u0438 \u0432\u0438\u0442\u0440\u0430\u0447\u0430\u044e\u0442\u044c 10 \u0445\u0432\u0438\u043b\u0438\u043d \u043d\u0430 \u0437\u0430\u0432\u0434\u0430\u043d\u043d\u044f.'),
        accept: (source, answer) => (source.match(/\d[\d,]*/g) ?? []).join() === (answer.match(/\d[\d,]*/g) ?? []).join(),
      }),
    );
    expect(out.kept).toEqual(['The total of 1,250,000 jobs was split into 25 batches of equal size.']);
    expect(out.text.startsWith('\u041f\u0440\u0430\u0446\u0456\u0432\u043d\u0438\u043a\u0438 \u0432\u0438\u0442\u0440\u0430\u0447\u0430\u044e\u0442\u044c 10 \u0445\u0432\u0438\u043b\u0438\u043d \u043d\u0430 \u0437\u0430\u0432\u0434\u0430\u043d\u043d\u044f. ')).toBe(true);
  });
});
