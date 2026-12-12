import {
  setupTranslateEnv, teardownTranslateEnv, PREFIX, submitJob, drain, runJob, ledgerOf, outputOf, itemRows, sleep,
} from '../test/env';
import type { TranslateEnv } from '../test/env';
import { markFenced } from '../../ledger/src/fenced';
import { DEFAULT_LANGUAGES } from '../../engine/src/testing/stub-engine';
import { handleFinalize, handlePrepare, handleUnit } from './index';

let env: TranslateEnv;
beforeAll(async () => {
  env = await setupTranslateEnv();
});
afterAll(async () => {
  await teardownTranslateEnv(env);
});

const signal = (): AbortSignal => new AbortController().signal;
const q = async (sql: string, params: unknown[] = []): Promise<any[]> => (await env.admin.query(sql, params)).rows;
const jobRow = async (jobId: string): Promise<any> => (await q('SELECT * FROM jobs WHERE id=$1', [jobId]))[0];
const unitRows = async (jobId: string): Promise<any[]> =>
  q('SELECT u.* FROM units u JOIN documents d ON d.id=u.document_id WHERE d.job_id=$1 ORDER BY position', [jobId]);
const memoCount = async (): Promise<number> => (await q('SELECT count(*)::int AS n FROM translation_memo'))[0].n;
const echoEngine = (): void => {
  env.stub.on('POST /translate', (request: any) => ({ status: 200, json: { translatedText: String((request.body as any).q) } }));
};
const prefixEngine = (): void => {
  env.stub.on('POST /translate', (request: any) => {
    const text = String((request.body as any).q);
    return { status: 200, json: { translatedText: PREFIX + (text.includes('REJECTME') ? text + ' 99' : text) } };
  });
};

describe('finding 4: finalize never deletes an object committed state may name', () => {
  it('keeps the output when the transaction committed and the connection then failed', async () => {
    const jobId = await submitJob(env, 'Cleanup paragraph here.\n');
    await drain(env, 'prepare');
    await drain(env, 'unit');
    const held = await env.queue.fetch('finalize');
    const flaky: any = {
      ...env.deps,
      queue: {
        ...env.queue,
        fencedWrite: async (h: any, fn: any, opts: any) => {
          const result = await env.queue.fencedWrite(h, fn, opts);
          if (opts.rows === 6) throw new Error('connection terminated before the commit was acknowledged');
          return result;
        },
      },
    };
    await expect(handleFinalize(flaky, held!)).rejects.toThrow('connection terminated');
    expect((await jobRow(jobId)).state).toBe('succeeded');
    const output = await outputOf(env, jobId);
    expect(output).not.toBeNull();
    expect(output).toContain(PREFIX + 'Cleanup paragraph here.');
  });

  it('still removes the object when the attempt is refused by the fence', async () => {
    const jobId = await submitJob(env, 'Stale finalize paragraph.\n');
    await drain(env, 'prepare');
    await drain(env, 'unit');
    const held = await env.queue.fetch('finalize');
    await expect(handleFinalize(env.deps, { ...held!, retryCount: held!.retryCount + 1 })).rejects.toMatchObject({ code: 'stale_attempt' });
    expect((await jobRow(jobId)).state).not.toBe('succeeded');
    expect(await outputOf(env, jobId)).toBeNull();
  });
});

describe('finding 7: the low confidence share counts blocks, not units', () => {
  it('a long block that keeps its source is a full share however many units it has', async () => {
    const md = 'REJECTME ' + 'ordinary word '.repeat(100) + '\n';
    const jobId = await submitJob(env, md);
    await runJob(env);
    const units = await unitRows(jobId);
    expect(units.length).toBeGreaterThan(5);
    const job = await jobRow(jobId);
    expect(job.state).toBe('succeeded');
    expect(job.low_confidence).toBe(true);
    expect(job.low_confidence_count).toBe(1);
  });
});

describe('finding 8: a rejected assembled block is recorded and not reusable', () => {
  const KEEP = process.env.UNIT_MAX_CHARS;
  afterEach(() => {
    if (KEEP === undefined) delete process.env.UNIT_MAX_CHARS; else process.env.UNIT_MAX_CHARS = KEEP;
    prefixEngine();
  });

  it('records the block with its reason and units, drops its memo entries, and translates again next time', async () => {
    process.env.UNIT_MAX_CHARS = '20';
    echoEngine();
    const md = 'Good morning everyone.\n';
    const memoBefore = await memoCount();
    const callsBefore = env.stub.count('/translate');
    const jobId = await submitJob(env, md);
    await runJob(env);
    const units = await unitRows(jobId);
    expect(units).toHaveLength(2);
    expect(units.every((u) => u.flag === null && u.text_source === 'engine')).toBe(true);
    expect(env.stub.count('/translate') - callsBefore).toBe(2);
    expect(await outputOf(env, jobId)).toContain('Good morning everyone.');
    const event = (await q("SELECT payload FROM job_events WHERE job_id=$1 AND kind='output_stored'", [jobId]))[0].payload;
    expect(event.flagged_blocks).toBe(1);
    expect(event.kept_source).toBe(2);
    expect(event.positions).toEqual([0, 1]);
    expect(event.flagged).toHaveLength(1);
    expect(event.flagged[0]).toMatchObject({ reason: 'untranslated_output', units: [0, 1] });
    expect(typeof event.flagged[0].block).toBe('string');
    expect(await memoCount()).toBe(memoBefore);
    const job = await jobRow(jobId);
    expect(job).toMatchObject({ low_confidence: true, low_confidence_count: 1 });
    // The failed candidate is not served from the memo to the next job.
    const again = await submitJob(env, md);
    await runJob(env);
    expect(env.stub.count('/translate') - callsBefore).toBe(4);
    expect((await unitRows(again)).map((u) => u.text_source)).toEqual(['engine', 'engine']);
  });
});

describe('finding 9: the last unit event reports every unit done', () => {
  it('two units finishing at the same moment leave the final event with done equal to total', async () => {
    const jobId = await submitJob(env, 'Alpha paragraph.\n\nBeta paragraph.\n');
    await drain(env, 'prepare');
    const a = await env.queue.fetch('unit');
    const b = await env.queue.fetch('unit');
    // Each completion pauses where it is about to append its event, until both are there or a short time has passed.
    let arrived = 0;
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    const timer = setTimeout(() => open(), 800);
    const meet = async (): Promise<void> => { arrived++; if (arrived >= 2) open(); await gate; };
    const racing: any = {
      ...env.deps,
      queue: {
        ...env.queue,
        fencedWrite: (h: any, fn: any, opts: any) => env.queue.fencedWrite(h, async (tx: any) => {
          const proxy: any = new Proxy(tx, {
            get(target, prop) {
              const value = (target as any)[prop];
              if (prop === '$executeRaw') {
                return async (strings: TemplateStringsArray, ...values: unknown[]) => {
                  if (strings.join('?').includes('append_job_event')) await meet();
                  return (target as any).$executeRaw(strings, ...values);
                };
              }
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          markFenced(proxy);
          return fn(proxy);
        }, opts),
      },
    };
    await Promise.all([handleUnit(racing, a!, signal()), handleUnit(racing, b!, signal())]);
    clearTimeout(timer);
    const events = await q("SELECT payload FROM job_events WHERE job_id=$1 AND kind='unit_done' ORDER BY seq", [jobId]);
    expect(events.map((e) => [e.payload.stage, e.payload.total])).toEqual([['translate', 2], ['translate', 2]]);
    expect(events.map((e) => e.payload.done)).toEqual([1, 2]);
  });
});

describe('finding 10: a unit that waited for another caller records a shared call', () => {
  it('waiting equal units: one engine call, one engine and one shared_call; sequential equal units: engine then memo', async () => {
    const before = env.stub.count('/translate');
    const jobId = await submitJob(env, 'Shared call paragraph.\n\nShared call paragraph.\n');
    await drain(env, 'prepare');
    const first = await env.queue.fetch('unit');
    const second = await env.queue.fetch('unit');
    let release!: () => void;
    const hang = new Promise<void>((r) => { release = r; });
    let inFlight!: () => void;
    const reached = new Promise<void>((r) => { inFlight = r; });
    const caller = handleUnit({ ...env.deps, afterEngineCall: async () => { inFlight(); await hang; } }, first!, signal());
    await reached;
    const waiter = handleUnit(env.deps, second!, signal());
    await sleep(600);
    release();
    await Promise.all([caller, waiter]);
    await drain(env, 'finalize');
    expect(env.stub.count('/translate') - before).toBe(1);
    expect(await ledgerOf(env, jobId)).toEqual({ reserved: 1, settled: 1, settledOk: 1 });
    expect((await unitRows(jobId)).map((u) => u.text_source).sort()).toEqual(['engine', 'shared_call']);

    const sequential = await submitJob(env, 'Sequential paragraph.\n\nSequential paragraph.\n');
    await runJob(env);
    expect((await unitRows(sequential)).map((u) => u.text_source)).toEqual(['engine', 'memo']);
  });
});

describe('finding 11: only an unsupported pair is a permanent refusal', () => {
  afterEach(() => env.stub.on('GET /languages', { status: 200, json: DEFAULT_LANGUAGES }));

  it('an outage while the pair is checked is retried, then the job translates', async () => {
    const jobId = await submitJob(env, 'Outage paragraph.\n');
    const held = await env.queue.fetch('prepare');
    env.stub.on('GET /languages', { status: 500, json: {} });
    await expect(handlePrepare(env.deps, held!)).rejects.toBeDefined();
    expect((await jobRow(jobId)).state).toBe('queued');
    expect((await itemRows(env, 'prepare', jobId))[0].state).toBe('active');
    env.stub.on('GET /languages', { status: 200, json: DEFAULT_LANGUAGES });
    await handlePrepare(env.deps, held!);
    await drain(env, 'unit');
    await drain(env, 'finalize');
    expect((await jobRow(jobId)).state).toBe('succeeded');
  });

  it('a pair the engine does not offer fails the job with the typed code', async () => {
    const jobId = await submitJob(env, 'Unsupported pair paragraph.\n', { target_language: 'xx' });
    await drain(env, 'prepare');
    const job = await jobRow(jobId);
    expect(job.state).toBe('failed');
    expect(job.error_code).toBe('unsupported_language_pair');
  });
});
