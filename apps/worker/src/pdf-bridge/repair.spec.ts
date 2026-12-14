import type { PostEngineStep } from '@document-translator/translate';
import { Budget, repairLimits, repairString } from './repair';
import type { BySentence, RepairLimits, RepairPorts } from './repair';

const SOURCE = 'One sentence. Another sentence {v1}.';
const HELD = { itemId: 'i', retryCount: 0 } as unknown as RepairPorts['held'];
const LIMITS: RepairLimits = { runBudgetMs: 5000, stringBudgetMs: 200, pathBudgetMs: 3000, parallel: 2 };

const bySentence: BySentence = async ({ text, translateOne, accept, signal }) => {
  const parts = text.split(/(?<=\.)\s+/);
  const out: string[] = [];
  const kept: string[] = [];
  for (const part of parts) {
    if (signal.aborted) throw signal.reason;
    const answer = await translateOne(part, signal);
    if (answer !== null && accept(part, answer)) out.push(answer);
    else { out.push(part); kept.push(part); }
  }
  return { text: out.join(' '), total: parts.length, kept };
};

function ports(over: Partial<RepairPorts> = {}, limits: RepairLimits = LIMITS): RepairPorts {
  return {
    step: undefined, held: HELD, jobId: 'job', subjectId: 'pdf-1', position: 0, source: 'en', target: 'uk', text: SOURCE,
    candidate: SOURCE, failure: 'language_mismatch', flagged: true,
    check: (text) => (text.includes('{v1}') && text !== SOURCE ? { ok: true } : { ok: false, reason: 'bad' }),
    placeholders: (text) => text.includes('{v1}'),
    units: async () => [],
    signal: new AbortController().signal,
    fallback: { translateOne: async (s) => `T(${s})`, accept: (s, t) => t !== s, bySentence },
    budget: new Budget(limits),
    ...over,
  };
}

const hang = (signal: AbortSignal): Promise<never> =>
  new Promise((_resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason));
  });

const clock = (): { value: number | null } => ({ value: null });

describe('the repair of a refused string', () => {
  it('uses the model text when it passes the check, and hands on the step record', async () => {
    const inTx = jest.fn();
    const step: PostEngineStep = async () => ({ text: 'Fixed {v1}', inTx });
    const out = await repairString(ports({ step }), clock());
    expect(out).toEqual({ text: 'Fixed {v1}', improved: true, notFull: false, inTx });
  });

  it('never lets a model text through that fails the check: the sentence path takes over', async () => {
    const step: PostEngineStep = async () => ({ text: 'no placeholder here', inTx: jest.fn() });
    const out = await repairString(ports({ step }), clock());
    expect(out.improved).toBe(false);
    expect(out.text).toBe('T(One sentence.) T(Another sentence {v1}.)');
    expect(out.notFull).toBe(false);
    expect(out.inTx).toBeDefined();
  });

  it('is not made worse by a throwing model: it falls to the sentences', async () => {
    const step: PostEngineStep = async () => { throw new Error('provider exploded'); };
    const out = await repairString(ports({ step }), clock());
    expect(out.text).toBe('T(One sentence.) T(Another sentence {v1}.)');
    // The step was called, so a request may have gone out: the string is never reported as "not sent".
    expect(out.modelNotSent).toBeUndefined();
  });

  it('hands the step the time limit of the string as its own signal, apart from the caller\'s stop', async () => {
    const seen: Array<{ signal: AbortSignal; limit: AbortSignal | undefined }> = [];
    const step: PostEngineStep = async (input) => { seen.push({ signal: input.signal, limit: input.limit }); return { text: null }; };
    await repairString(ports({ step }), clock());
    expect(seen).toHaveLength(1);
    expect(seen[0]!.limit).toBeInstanceOf(AbortSignal);
    expect(seen[0]!.limit).not.toBe(seen[0]!.signal);
  });

  it('is not hung by a model that never answers: the string budget ends it', async () => {
    const step: PostEngineStep = ({ signal }) => hang(signal);
    const started = Date.now();
    const out = await repairString(ports({ step }), clock());
    expect(Date.now() - started).toBeLessThan(2000);
    expect(out.improved).toBe(false);
    expect(out.text).toContain('T(One sentence.)');
  });

  it('does not swallow the stop of the caller', async () => {
    const controller = new AbortController();
    const step: PostEngineStep = ({ signal }) => hang(signal);
    const pending = repairString(ports({ step, signal: controller.signal }), clock());
    controller.abort(new Error('gone'));
    await expect(pending).rejects.toThrow('gone');
  });

  it('does not swallow a stale attempt', async () => {
    const step: PostEngineStep = async () => { throw Object.assign(new Error('stale'), { code: 'stale_attempt' }); };
    await expect(repairString(ports({ step }), clock())).rejects.toThrow('stale');
  });

  it('asks no model once the run budget is used up', async () => {
    const step = jest.fn(async () => ({ text: 'Fixed {v1}' }));
    const started = { value: 1000 };
    const out = await repairString(ports({ step, now: () => 1000 + LIMITS.runBudgetMs }), started);
    expect(step).not.toHaveBeenCalled();
    expect(out.improved).toBe(false);
  });

  it('runs at most the allowed number of repairs at once', async () => {
    let running = 0;
    let peak = 0;
    const step: PostEngineStep = async () => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running -= 1;
      return { text: 'Fixed {v1}' };
    };
    const budget = new Budget({ ...LIMITS, stringBudgetMs: 2000 });
    const started = clock();
    const outs = await Promise.all([1, 2, 3, 4, 5].map(() => repairString(ports({ step, budget }), started)));
    expect(outs.every((o) => o.improved)).toBe(true);
    expect(peak).toBe(2);
  });

  it('gives a slot back when the repair ends in failure', async () => {
    const budget = new Budget({ ...LIMITS, parallel: 1 });
    const step: PostEngineStep = async () => { throw new Error('x'); };
    const started = clock();
    await repairString(ports({ step, budget }), started);
    await repairString(ports({ step, budget }), started);
    const ok: PostEngineStep = async () => ({ text: 'Fixed {v1}' });
    expect((await repairString(ports({ step: ok, budget }), started)).improved).toBe(true);
  });

  it('counts a string that kept a sentence as not fully translated', async () => {
    const fallback = { translateOne: async (s: string) => (s.startsWith('One') ? null : `T(${s})`), accept: (s: string, t: string) => t !== s, bySentence };
    const out = await repairString(ports({ fallback }), clock());
    expect(out.text).toBe('One sentence. T(Another sentence {v1}.)');
    expect(out.notFull).toBe(true);
  });

  it('counts a string whose sentences were all translated as fully translated', async () => {
    const out = await repairString(ports(), clock());
    expect(out.notFull).toBe(false);
  });

  it('keeps the whole source text when a placeholder is lost over the string', async () => {
    const fallback = { translateOne: async (s: string) => s.replace('{v1}', ''), accept: () => true, bySentence };
    const out = await repairString(ports({ fallback }), clock());
    expect(out).toEqual({ text: SOURCE, improved: false, notFull: true });
  });

  it('keeps the source text when no sentence path is wired and no model repaired it', async () => {
    const out = await repairString(ports({ fallback: null }), clock());
    expect(out).toEqual({ text: SOURCE, improved: false, notFull: true });
  });

  it('lets an accepted answer that only looked untranslated stand', async () => {
    const out = await repairString(ports({ failure: null, candidate: 'Accepted {v1}', step: async () => ({ text: null }) }), clock());
    expect(out).toEqual({ text: 'Accepted {v1}', improved: false, notFull: false });
  });

  it('lets an engine failure pass through the sentence path instead of calling it a fault of the text', async () => {
    const fallback = { translateOne: async () => { throw Object.assign(new Error('engine down'), { code: 'engine_unavailable' }); }, accept: () => true, bySentence };
    await expect(repairString(ports({ fallback }), clock())).rejects.toMatchObject({ code: 'engine_unavailable' });
  });

  it('keeps one refused sentence as source and translates the others around it', async () => {
    const text = 'First one. Second one. Third one.';
    const fallback = { translateOne: async (s: string) => (s.startsWith('Second') ? null : `T(${s})`), accept: (s: string, t: string) => t !== s, bySentence };
    const out = await repairString(ports({ text, candidate: text, fallback, placeholders: () => true }), clock());
    expect(out).toEqual({ text: 'T(First one.) Second one. T(Third one.)', improved: false, notFull: true });
  });

  it('keeps the source and counts the string when the deadline of the whole path passes', async () => {
    const slow = { translateOne: ((_s: string, signal: AbortSignal) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason)))) as any, accept: () => true, bySentence };
    const out = await repairString(ports({ fallback: slow }, { ...LIMITS, pathBudgetMs: 100 }), clock());
    expect(out).toEqual({ text: SOURCE, improved: false, notFull: true });
  });

  it('passes the source language to the sentence module', async () => {
    const seen = jest.fn(async () => ({ text: SOURCE, total: 1, kept: [] as string[] }));
    await repairString(ports({ fallback: { translateOne: async () => null, accept: () => true, bySentence: seen as unknown as BySentence } }), clock());
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ language: 'en', text: SOURCE }));
  });
});

describe('which flagged strings of a run reach the model (virtual time)', () => {
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  /** Every arrival asks for a repair at its time; the model of each takes `modelMs`. Returns the outcomes and the model calls. */
  async function run(arrivals: Array<{ at: number; flagged: boolean }>, modelMs: number) {
    // The limits of the worker as deployed: the default budget, which reads `repairLimits` itself.
    const budget = new Budget();
    const started = clock();
    let calls = 0;
    const step: PostEngineStep = async () => { calls += 1; await sleep(modelMs); return { text: 'Fixed {v1}' }; };
    const pending = arrivals.map(async ({ at, flagged }) => {
      await sleep(at);
      return repairString(
        flagged ? ports({ step, budget, flagged }) : ports({ step, budget, flagged, failure: null, candidate: 'Accepted {v1}' }),
        started,
      );
    });
    await jest.advanceTimersByTimeAsync(600_000);
    return { outs: await Promise.all(pending), calls: () => calls };
  }

  it('the limits of the worker are pinned (the owner has not decided to change them), and the default budget uses them', () => {
    expect(repairLimits).toEqual({ runBudgetMs: 120_000, stringBudgetMs: 60_000, pathBudgetMs: 150_000, parallel: 2 });
    expect(new Budget().limits).toBe(repairLimits);
  });

  it('45 flagged strings asked together, 45 s of model each: 6 reach the model and the 39 others say they were not sent', async () => {
    const { outs, calls } = await run(Array.from({ length: 45 }, () => ({ at: 0, flagged: true })), 45_000);
    expect(calls()).toBe(6);
    expect(outs.filter((o) => o.improved)).toHaveLength(6);
    expect(outs.filter((o) => o.modelNotSent === 'slots_busy')).toHaveLength(39);
    expect(outs.filter((o) => o.improved && o.modelNotSent !== undefined)).toHaveLength(0);
  });

  it('a flagged string that asks after the window of the run has closed is not sent, and says so', async () => {
    const { outs, calls } = await run([{ at: 0, flagged: true }, { at: 130_000, flagged: true }], 1000);
    expect(calls()).toBe(1);
    expect(outs[0]).toMatchObject({ improved: true });
    expect(outs[1]).toMatchObject({ improved: false, modelNotSent: 'run_budget' });
  });

  it('strings the improvement rule does not flag neither start the window of the run nor take a slot', async () => {
    // 60 accepted strings in the first 99 s, then 45 flagged ones from 130 s on. The window opens with the first flagged one.
    const arrivals = [
      ...Array.from({ length: 60 }, (_, i) => ({ at: i * 1650, flagged: false })),
      ...Array.from({ length: 45 }, (_, i) => ({ at: 130_000 + i * 500, flagged: true })),
    ];
    const { outs, calls } = await run(arrivals, 5000);
    expect(calls()).toBe(45);
    expect(outs.slice(60).every((o) => o.improved)).toBe(true);
    expect(outs.slice(0, 60).every((o) => !o.improved && o.modelNotSent === undefined)).toBe(true);
  });

  it('a string that is not flagged is never reported as not sent, also after the window has closed', async () => {
    const { outs } = await run([{ at: 0, flagged: true }, { at: 130_000, flagged: false }], 1000);
    expect(outs[1]).toEqual({ text: 'Accepted {v1}', improved: false, notFull: false });
  });
});
