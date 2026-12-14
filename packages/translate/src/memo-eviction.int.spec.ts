import { setupTranslateEnv, teardownTranslateEnv, PREFIX, submitJob, drain, runJob, sleep } from '../test/env';
import type { TranslateEnv } from '../test/env';
import { handleFinalize, handleUnit } from './index';

// Two units of at most 20 characters: 'Good morning' and 'everyone.'.
let env: TranslateEnv;
const KEEP = process.env.UNIT_MAX_CHARS;
beforeAll(async () => {
  process.env.UNIT_MAX_CHARS = '20';
  env = await setupTranslateEnv();
});
afterAll(async () => {
  if (KEEP === undefined) delete process.env.UNIT_MAX_CHARS; else process.env.UNIT_MAX_CHARS = KEEP;
  await teardownTranslateEnv(env);
});

const q = async (sql: string, params: unknown[] = []): Promise<any[]> => (await env.admin.query(sql, params)).rows;
const memoRows = async (): Promise<Array<{ key: string; text: string }>> =>
  q('SELECT key, text FROM translation_memo ORDER BY key');
const unitRows = async (jobId: string): Promise<any[]> =>
  q('SELECT u.* FROM units u JOIN documents d ON d.id=u.document_id WHERE d.job_id=$1 ORDER BY position', [jobId]);
const echoEngine = (): void => {
  env.stub.on('POST /translate', (request: any) => ({ status: 200, json: { translatedText: String((request.body as any).q) } }));
};
const prefixEngine = (): void => {
  env.stub.on('POST /translate', (request: any) => ({ status: 200, json: { translatedText: PREFIX + String((request.body as any).q) } }));
};

describe('memo invalidation is a compare-and-delete', () => {
  it('a finalize that evicted and was killed before publishing does not delete the newer accepted answers on redelivery', async () => {
    const md = 'Good morning everyone.\n';
    const baseline = await memoRows();
    echoEngine();
    const jobA = await submitJob(env, md);
    await drain(env, 'prepare');
    await drain(env, 'unit');
    expect(await unitRows(jobA)).toHaveLength(2);
    expect((await memoRows()).length - baseline.length).toBe(2);
    const heldA = await env.queue.fetch('finalize');
    expect(heldA).not.toBeNull();

    // A evicts its two rejected answers, then dies before the publication write.
    const killed: any = {
      ...env.deps,
      queue: {
        ...env.queue,
        fencedWrite: async (h: any, fn: any, opts: any) => {
          if (opts.rows === 6) throw new Error('killed before publish');
          return env.queue.fencedWrite(h, fn, opts);
        },
      },
    };
    await expect(handleFinalize(killed, heldA!)).rejects.toThrow('killed before publish');
    expect(await memoRows()).toEqual(baseline);

    // B stores accepted answers under the same two keys.
    prefixEngine();
    const callsB = env.stub.count('/translate');
    const jobB = await submitJob(env, md);
    await runJob(env);
    expect(env.stub.count('/translate') - callsB).toBe(2);
    expect((await q('SELECT low_confidence FROM jobs WHERE id=$1', [jobB]))[0].low_confidence).toBe(false);
    const afterB = await memoRows();
    expect(afterB.length - baseline.length).toBe(2);
    expect(afterB.every((r) => r.text.startsWith(PREFIX.trim()))).toBe(true);

    // A's finalize is delivered again and meets the window between reading an entry and deleting it: its read still
    // shows its own rejected candidate while B's answer is already stored. The delete itself must refuse.
    const stale: any = {
      ...killed,
      memo: {
        ...env.deps.memo,
        peek: async (key: string) => {
          const current = await env.deps.memo.peek(key);
          return current === null ? null : current.slice(PREFIX.trim().length + 1);
        },
        evict: (tx: any, key: string, expected: string) => env.deps.memo.evict(tx, key, expected),
      },
    };
    await expect(handleFinalize(stale, heldA!)).rejects.toThrow('killed before publish');
    expect(await memoRows()).toEqual(afterB);

    // A's finalize is delivered again: it rejects the same block, and B's entries stay.
    await handleFinalize(env.deps, heldA!);
    expect(await memoRows()).toEqual(afterB);

    // C reuses B's answers without calling the engine.
    const callsC = env.stub.count('/translate');
    const jobC = await submitJob(env, md);
    await runJob(env);
    expect(env.stub.count('/translate') - callsC).toBe(0);
    expect((await unitRows(jobC)).map((u) => u.text_source)).toEqual(['memo', 'memo']);
  });

  it('a block whose one unit was memoized and another kept source drops the memoized entry too', async () => {
    const md = 'Good evening friends.\n';
    const before = await memoRows();
    env.stub.on('POST /translate', (request: any) => {
      const text = String((request.body as any).q);
      return { status: 200, json: { translatedText: text.endsWith('friends.') ? text + ' 99' : text } };
    });
    const jobId = await submitJob(env, md);
    await runJob(env);
    const units = await unitRows(jobId);
    expect(units).toHaveLength(2);
    expect(units.map((u) => u.flag)).toEqual([null, 'kept_source']);
    expect(units[0].text_source).toBe('engine');
    expect(await memoRows()).toEqual(before);
    prefixEngine();
  });
});

const uk = (hex: string): string => String.fromCodePoint(...hex.split(' ').map((h) => parseInt(h, 16)));
const EVENING = uk('414 43e 431 440 43e 433 43e 20 432 435 447 43e 440 430');
const FRIENDS_BAD = `${uk('434 440 443 437 456')}. 99`;
const signal = (): AbortSignal => new AbortController().signal;
const siblingEngine = (first: string, answer: string, bad: string): void => {
  env.stub.on('POST /translate', (request: any) => {
    const text = String((request.body as any).q);
    return { status: 200, json: { translatedText: text.trim() === first ? answer : text.endsWith('friends.') ? bad : text } };
  });
};

describe('a job evicts only what it produced itself', () => {
  it('a memo hit accepted by another job survives a kept-source sibling; a third job makes no engine call', async () => {
    siblingEngine('Good evening', EVENING, FRIENDS_BAD);
    const jobB = await submitJob(env, 'Good evening\n');
    await runJob(env);
    expect((await unitRows(jobB))[0].text_source).toBe('engine');
    const afterB = await memoRows();

    const jobA = await submitJob(env, 'Good evening friends.\n');
    await runJob(env);
    const units = await unitRows(jobA);
    expect(units.map((u) => u.text_source)).toEqual(['memo', null]);
    expect(units.map((u) => u.flag)).toEqual([null, 'kept_source']);
    expect(await memoRows()).toEqual(afterB);

    const calls = env.stub.count('/translate');
    const jobC = await submitJob(env, 'Good evening\n');
    await runJob(env);
    expect(env.stub.count('/translate') - calls).toBe(0);
    expect((await unitRows(jobC))[0].text_source).toBe('memo');
  });

  it('a shared_call hit accepted by the job that called the engine survives a kept-source sibling', async () => {
    siblingEngine('Happy summer', uk('429 430 441 43b 438 432 43e 433 43e 20 43b 456 442 430'), FRIENDS_BAD);
    const jobB = await submitJob(env, 'Happy summer\n');
    const jobA = await submitJob(env, 'Happy summer friends.\n');
    await drain(env, 'prepare');
    const itemB = await env.queue.fetch('unit');
    const waitingA = await env.queue.fetch('unit');
    const failingA = await env.queue.fetch('unit');
    let release!: () => void;
    const hang = new Promise<void>((r) => { release = r; });
    let inFlight!: () => void;
    const reached = new Promise<void>((r) => { inFlight = r; });
    const caller = handleUnit({ ...env.deps, afterEngineCall: async () => { inFlight(); await hang; } }, itemB!, signal());
    await reached;
    const waiter = handleUnit(env.deps, waitingA!, signal());
    await sleep(600);
    const failing = handleUnit(env.deps, failingA!, signal());
    await failing;
    release();
    await Promise.all([caller, waiter]);
    await drain(env, 'finalize');
    expect((await unitRows(jobB)).map((u) => u.text_source)).toEqual(['engine']);
    expect((await unitRows(jobA)).map((u) => u.text_source)).toEqual(['shared_call', null]);
    expect((await unitRows(jobA)).map((u) => u.flag)).toEqual([null, 'kept_source']);

    const calls = env.stub.count('/translate');
    const jobC = await submitJob(env, 'Happy summer\n');
    await runJob(env);
    expect(env.stub.count('/translate') - calls).toBe(0);
    expect((await unitRows(jobC))[0].text_source).toBe('memo');
  });
});
