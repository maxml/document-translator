import { randomUUID } from 'node:crypto';
import type { HandlerEntry, HeldAttempt } from '@document-translator/queue';
import { startRuntime } from './index';
import { EngineOutageError, outageOf, outageWaitS } from './outage';

// The packages are not built for a unit run; the runtime needs only these two names from the queue package.
jest.mock('@document-translator/queue', () => ({
  QueueError: class QueueError extends Error {
    constructor(readonly code: string, message: string) { super(message); }
  },
}), { virtual: true });
jest.mock('@document-translator/queue/liveness', () => ({ createClaims: () => mockClaims }), { virtual: true });

// The property: an engine that is unreachable or times out is an outage, not a fault of the unit: it never uses up the
// unit's failure cap, and it is bounded by the job deadline. Here the real loop, the real item runner and the real
// counting run on a queue kept in memory, with the shipped caps and waits and a clock the test moves.

interface Item {
  id: string; kind: string; state: 'created' | 'retry' | 'active' | 'completed' | 'failed';
  startAfter: number; started: boolean; retryCount: number; data: Record<string, unknown>;
}
interface UnitRow { failures: number; deliveries: number; dead: string | null }

let items: Item[] = [];
let units: Map<string, UnitRow> = new Map();
let jobState = 'running';
let jobError: string | null = null;

const find = (held: HeldAttempt): Item => {
  const item = items.find((i) => i.id === held.itemId);
  if (item === undefined || item.state !== 'active' || item.retryCount !== held.retryCount) {
    throw Object.assign(new Error('stale'), { code: 'stale_attempt' });
  }
  return item;
};

const mockClaims = {
  touch: async () => true,
  release: async (_tx: unknown, held: HeldAttempt, delayS: number) => {
    const item = find(held);
    item.state = 'retry';
    item.startAfter = Date.now() + delayS * 1000;
  },
  end: async (_tx: unknown, held: HeldAttempt) => { find(held).state = 'failed'; },
};

function statement(held: HeldAttempt) {
  return async (strings: TemplateStringsArray, ...values: unknown[]): Promise<any> => {
    const sql = strings.join('?');
    const unit = units.get(String(held.data.unitId));
    if (sql.includes('SELECT state FROM jobs')) return [{ state: jobState }];
    if (sql.includes('delivery_count = delivery_count + 1')) return [{ delivery_count: (unit!.deliveries += 1) }];
    if (sql.includes('failure_count = failure_count + 1')) return [{ failure_count: (unit!.failures += 1) }];
    if (sql.includes("SET state = 'dead'")) { unit!.dead = String(values[0]); return 1; }
    if (sql.includes('transition_job')) { jobState = 'failed'; jobError = String(values[1]); return 1; }
    if (sql.includes('{runtimeOutage}')) { find(held).data.runtimeOutage = JSON.parse(String(values[0])); return 1; }
    if (sql.includes('append_job_event')) return 1;
    throw new Error('statement not expected here: ' + sql);
  };
}

const queue = {
  fetch: async (kind: string): Promise<HeldAttempt | null> => {
    const item = items.find((i) => i.kind === kind && (i.state === 'created' || i.state === 'retry') && i.startAfter <= Date.now());
    if (item === undefined) return null;
    if (item.started) item.retryCount += 1;
    item.started = true;
    item.state = 'active';
    return { itemId: item.id, kind, retryCount: item.retryCount, data: structuredClone(item.data) };
  },
  fencedWrite: async (held: HeldAttempt, fn: (tx: any) => Promise<unknown>) => {
    find(held);
    return fn({ $queryRaw: statement(held), $executeRaw: statement(held) });
  },
  complete: async (_tx: unknown, held: HeldAttempt) => { find(held).state = 'completed'; },
};

const db = { $queryRaw: async () => [{ state: jobState }], $executeRaw: async () => 0 };
const deadlines = {
  base: { QUEUE_SUPERVISION_INTERVAL_S: 5, QUEUE_HEARTBEAT_INTERVAL_S: 15, STOP_GRACE_PERIOD_S: 30 },
  shutdownWindowS: 16,
};

function addUnits(count: number, retryCount = 0, outages = 0): void {
  for (let i = 0; i < count; i++) {
    const unitId = randomUUID();
    units.set(unitId, { failures: 0, deliveries: retryCount, dead: null });
    items.push({
      id: randomUUID(), kind: 'unit', state: 'created', startAfter: 0, started: retryCount > 0,
      retryCount: Math.max(0, retryCount - 1),
      data: { jobId: randomUUID(), unitId, ...(outages > 0 ? { runtimeOutage: { code: 'engine_unavailable', count: outages, attempt: retryCount - 1 } } : {}) },
    });
  }
}

const engineError = (code: string, httpStatus?: number): Error =>
  Object.assign(new Error(code), { name: 'EngineError', code, ...(httpStatus === undefined ? {} : { httpStatus }) });

const lostError = (code: string): Error => Object.assign(engineError(code), { lostAtWork: true });

let runtime: ReturnType<typeof startRuntime> | undefined;

/** Starts the real runtime with a handler that runs `work` and then completes its item; returns the times it ran at. */
function start(work: (held: HeldAttempt, signal: AbortSignal) => Promise<void> | void): number[] {
  const calls: number[] = [];
  const entry = {
    id: 'unit', path: 'unit/handler.ts',
    module: {
      kind: 'unit', deadline: 3600,
      handle: async (held: HeldAttempt, signal: AbortSignal) => {
        calls.push(Date.now());
        await work(held, signal);
        await queue.fencedWrite(held, (tx) => queue.complete(tx, held));
      },
    },
  } as unknown as HandlerEntry;
  runtime = startRuntime({ queue: queue as any, db: db as any, handlers: [entry], deadlines: deadlines as any, env: {} });
  return calls;
}

beforeEach(() => {
  items = [];
  units = new Map();
  jobState = 'running';
  jobError = null;
  jest.useFakeTimers();
  jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
});
afterEach(async () => {
  const stopping = runtime?.stop();
  await jest.advanceTimersByTimeAsync(20_000);
  await stopping;
  runtime = undefined;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('what counts as an outage', () => {
  test.each([
    ['nothing answered', engineError('engine_unavailable'), 'engine_unavailable'],
    ['a proxy or a starting engine answered 503', engineError('engine_unavailable', 503), 'engine_unavailable'],
    ['the engine is too busy', engineError('engine_unavailable', 429), 'engine_unavailable'],
    ['the call timed out', engineError('engine_timeout'), 'engine_unavailable'],
    ['the call ended by its own time limit', engineError('aborted'), 'engine_unavailable'],
    ['the PDF engine is away', new EngineOutageError('pdf_engine_unavailable', 'x'), 'pdf_engine_unavailable'],
    ['the engine is up and failed on this text', engineError('engine_unavailable', 500), null],
    ['the engine gave a bad answer', engineError('engine_bad_output'), null],
    ['the handler crashed', new TypeError('boom'), null],
    ['a database error with a code', Object.assign(new Error('x'), { code: 'engine_unavailable' }), null],
    ['nothing at all', undefined, null],
  ])('%s', (_name, error, expected) => {
    expect(outageOf(error, false)?.code ?? null).toBe(expected);
  });

  test('only an engine that says it was lost at work was lost at work', () => {
    expect(outageOf(engineError('engine_timeout'), false)).toEqual({ code: 'engine_unavailable', lost: false });
    expect(outageOf(lostError('engine_timeout'), false)).toEqual({ code: 'engine_unavailable', lost: true });
    expect(outageOf(new EngineOutageError('pdf_engine_unavailable', 'x'), false)).toEqual({ code: 'pdf_engine_unavailable', lost: false });
    expect(outageOf(new EngineOutageError('pdf_engine_unavailable', 'x', { lostAtWork: true }), false)).toEqual({ code: 'pdf_engine_unavailable', lost: true });
  });

  test('an attempt the runtime ended itself is not an outage', () => {
    expect(outageOf(engineError('aborted'), true)).toBeNull();
    expect(outageOf(lostError('aborted'), true)).toBeNull();
  });

  test('the waits double from the base wait and stay at the longest one', () => {
    expect([1, 2, 3, 4, 5, 500, 5000].map((n) => outageWaitS(n, 5))).toEqual([5, 10, 20, 30, 30, 30, 30]);
  });
});

describe('the worker loop while an engine is away', () => {
  test.each([
    ['refused', () => engineError('engine_unavailable')],
    ['timed out', () => engineError('engine_timeout')],
    ['PDF engine away', () => new EngineOutageError('pdf_engine_unavailable', 'away')],
  ])('a job survives 25 seconds without the engine (%s): nothing is counted and every unit completes', async (_name, error) => {
    addUnits(4);
    const until = Date.now() + 25_000;
    start(() => { if (Date.now() < until) throw error(); });
    await jest.advanceTimersByTimeAsync(25_000 + 31_000);
    expect(items.map((i) => i.state)).toEqual(['completed', 'completed', 'completed', 'completed']);
    expect([...units.values()].map((u) => [u.failures, u.dead])).toEqual(Array(4).fill([0, null]));
    expect(jobState).toBe('running');
  });

  test('one unit outlasts an hour without the engine: far more deliveries than the cap, none of them held against it', async () => {
    addUnits(1);
    const until = Date.now() + 3_600_000;
    const calls = start(() => { if (Date.now() < until) throw engineError('engine_unavailable'); });
    await jest.advanceTimersByTimeAsync(3_600_000 + 31_000);
    expect(calls.length).toBeGreaterThan(21);
    expect(items[0]!.state).toBe('completed');
    expect([...units.values()][0]).toMatchObject({ failures: 0, dead: null });
  });

  test('a thousand queued units make no busy loop: the engine is asked once per wait, not once per unit', async () => {
    addUnits(1000);
    const calls = start(() => { throw engineError('engine_unavailable'); });
    await jest.advanceTimersByTimeAsync(600_000);
    // 5, 10 and 20 seconds, then one attempt every 30 seconds.
    expect(calls.length).toBeLessThanOrEqual(3 + 600 / 30);
    expect(calls.length).toBeGreaterThan(15);
  });

  test('when the engine returns the units go one at a time and the next outage starts with the short wait again', async () => {
    addUnits(50);
    let away = true;
    let running = 0;
    let most = 0;
    const calls = start(async () => {
      if (away) throw engineError('engine_unavailable');
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 100));
      running -= 1;
    });
    await jest.advanceTimersByTimeAsync(120_000);
    away = false;
    await jest.advanceTimersByTimeAsync(31_000);
    expect(most).toBe(1);
    expect(items.filter((i) => i.state === 'completed').length).toBeGreaterThan(40);
    addUnits(3);
    away = true;
    calls.length = 0;
    await jest.advanceTimersByTimeAsync(16_000);
    expect(calls.slice(0, 2).length).toBe(2);
    expect(calls[1]! - calls[0]!).toBeLessThan(6_000);
  });

  test('a stop does not wait for the outage', async () => {
    addUnits(1);
    start(() => { throw engineError('engine_unavailable'); });
    await jest.advanceTimersByTimeAsync(60_000);
    let stopped = false;
    const stopping = runtime!.stop().then(() => { stopped = true; });
    await jest.advanceTimersByTimeAsync(10);
    expect(stopped).toBe(true);
    await stopping;
  });

  test('a job that ended while its item waited is not worked on again', async () => {
    addUnits(1);
    const calls = start(() => { throw engineError('engine_unavailable'); });
    await jest.advanceTimersByTimeAsync(60_000);
    const before = calls.length;
    jobState = 'cancelled';
    await jest.advanceTimersByTimeAsync(31_000);
    expect(calls.length).toBe(before);
    expect(items[0]!.state).toBe('completed');
  });
});

// The property: a document that itself makes the engine fail ends within a small number of attempts with a clear error,
// while an engine that is away for any other reason is waited for.
describe('a document that makes the engine fail', () => {
  test.each([
    ['the translation engine drops the connection on it', () => lostError('engine_unavailable')],
    ['the translation engine times out on it', () => lostError('engine_timeout')],
    ['the PDF engine dies on it', () => new EngineOutageError('pdf_engine_unavailable', 'x', { lostAtWork: true })],
  ])('%s: the job ends at the fifth loss and names the document', async (_name, error) => {
    addUnits(1);
    const calls = start(() => { throw error(); });
    await jest.advanceTimersByTimeAsync(300_000);
    expect(calls.length).toBe(5);
    expect(items[0]!.state).toBe('failed');
    expect([...units.values()][0]).toMatchObject({ failures: 0, dead: 'document_breaks_engine' });
    expect([jobState, jobError]).toEqual(['failed', 'document_breaks_engine']);
  });

  test('attempts that found no engine between the losses count nothing', async () => {
    addUnits(1);
    let n = 0;
    start(() => { n += 1; throw n % 4 === 0 ? lostError('engine_unavailable') : engineError('engine_unavailable'); });
    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(n).toBe(20);
    expect(jobError).toBe('document_breaks_engine');
  });

  test('a person who restarts the engine four times during one document still gets the translation', async () => {
    addUnits(1);
    let n = 0;
    start(() => {
      n += 1;
      if (n > 12) return;
      throw n % 3 === 1 ? lostError('engine_unavailable') : engineError('engine_unavailable');
    });
    await jest.advanceTimersByTimeAsync(600_000);
    expect(items[0]!.state).toBe('completed');
    expect(jobError).toBeNull();
  });

  test('the units of other documents lose one short wait per loss, and the engine gets that wait after a timeout', async () => {
    addUnits(1);
    const bad = items[0]!.id;
    addUnits(200);
    const calls = start((held) => { if (held.itemId === bad) throw lostError('engine_timeout'); });
    await jest.advanceTimersByTimeAsync(4_900);
    expect(calls.length).toBe(1);
    await jest.advanceTimersByTimeAsync(6_000);
    expect(items.filter((i) => i.state === 'completed').length).toBe(200);
  });
});

describe('the bounds that stay', () => {
  test.each([
    ['a crash of the handler', () => new Error('boom')],
    ['a bad answer', () => engineError('engine_bad_output')],
    ['an engine that fails on this text', () => engineError('engine_unavailable', 500)],
  ])('%s ends the unit at the failure cap', async (_name, error) => {
    addUnits(1);
    const calls = start(() => { throw error(); });
    await jest.advanceTimersByTimeAsync(60_000);
    expect(calls.length).toBe(3);
    expect([...units.values()][0]).toMatchObject({ failures: 3, dead: 'handler_failed' });
    expect(jobState).toBe('failed');
  });

  test('a fault is still counted when outages came before and between', async () => {
    addUnits(1);
    let n = 0;
    start(() => { n += 1; throw n % 2 === 1 ? engineError('engine_unavailable') : new Error('boom'); });
    await jest.advanceTimersByTimeAsync(300_000);
    expect(n).toBe(6);
    expect([...units.values()][0]).toMatchObject({ failures: 3, dead: 'handler_failed' });
  });

  test.each([
    ['20 killed deliveries', 20, 0, 'delivery_limit'],
    ['20 killed deliveries and 5 outages', 25, 5, 'delivery_limit'],
    ['19 killed deliveries and 5 outages', 24, 5, null],
  ])('%s: only the killed ones use up the delivery cap', async (_name, deliveries, outages, dead) => {
    addUnits(1, deliveries, outages);
    start(() => undefined);
    await jest.advanceTimersByTimeAsync(1_000);
    expect([...units.values()][0]!.dead).toBe(dead);
    expect(items[0]!.state).toBe(dead === null ? 'completed' : 'failed');
  });
});
