import {
  enqueueItem,
  enqueueUnit,
  failureEvents,
  itemRow,
  seedUnitJob,
  setupWorkerEnv,
  spawnWorker,
  teardownWorkerEnv,
  unitRow,
  waitFor,
  type WorkerEnv,
  type WorkerProc,
} from './test/worker-helpers';

// Hostile review r1 of DT-057: each test states the property a fix has to close.
const OPTS = { env: { QUEUE_EXPIRY_S: '20' } };
const GRACE_MS = 4000; // STOP_GRACE_PERIOD_S of the FAST values
const TIMEOUT = 240_000;

let env: WorkerEnv | undefined;
afterEach(async () => {
  await teardownWorkerEnv(env);
  env = undefined;
});

async function ready(e: WorkerEnv, opts = OPTS): Promise<WorkerProc> {
  const w = spawnWorker(e, opts);
  await w.waitReady();
  return w;
}

describe('review r1 of DT-057', () => {
  test('sigterm releases the item of a handler that honours the signal by rejecting', async () => {
    const e = await setupWorkerEnv();
    env = e;
    const seed = await seedUnitJob(e, { units: 1 });
    const unitId = seed.unitIds[0];
    const a = await ready(e);
    const itemId = await enqueueUnit(e, seed, 0, { mode: 'hold-throw' });
    await a.waitEvent((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId);
    const b = await ready(e);
    const t0 = Date.now();
    a.signal('SIGTERM');
    expect((await a.waitExit(15_000)).code).toBe(0);
    // Released, not left to the expiry (20 s here): fetched again well before it.
    const handled = await waitFor(
      async () => b.events.find((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId && ev.retry === 1) ?? null,
      { timeoutMs: 40_000 },
    ).catch(() => null);
    const at = handled === null ? Infinity : handled.at - t0;
    expect(at).toBeLessThan(12_000);
    const unit = await unitRow(e, unitId);
    expect(unit.failure_count).toBe(0);
    expect(await failureEvents(e, seed.jobId)).toEqual([]);
  }, TIMEOUT);

  test('the item in hand is released before the container runtime kills at the end of the stop grace period', async () => {
    // compose/worker.yml stop_grace_period equals STOP_GRACE_PERIOD_S (both 30 s as shipped, pinned by
    // compose-worker.spec). The container runtime sends SIGKILL when that period ends, so the release has
    // to be committed before it. Here SIGKILL lands 100 ms before the end of the FAST grace period.
    const e = await setupWorkerEnv();
    env = e;
    const seed = await seedUnitJob(e, { units: 1 });
    const a = await ready(e);
    const itemId = await enqueueUnit(e, seed, 0, { mode: 'ignore' });
    await a.waitEvent((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId);
    const b = await ready(e);
    const t0 = Date.now();
    a.signal('SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, GRACE_MS - 100));
    if (a.exit === null) a.signal('SIGKILL');
    await a.waitExit(15_000);
    const handled = await waitFor(
      async () => b.events.find((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId && ev.retry === 1) ?? null,
      { timeoutMs: 40_000 },
    ).catch(() => null);
    const at = handled === null ? Infinity : handled.at - t0;
    expect(at).toBeLessThan(12_000);
  }, TIMEOUT);

  test('kills cost no failure for an item that carries no unit and no job', async () => {
    // A kind other than unit, without jobId (an upload inspection, a chat turn): two restarts and one
    // reported failure are one failure, below UNIT_FAILURE_MAX = 3, so the item must still complete.
    const e = await setupWorkerEnv();
    env = e;
    const procs: WorkerProc[] = [];
    try {
      let proc = await ready(e, { env: {} });
      procs.push(proc);
      const itemId = await enqueueItem(e, 'prepare', { mode: 'script', script: ['die', 'die', 'fail', 'ok'] });
      for (let k = 0; k < 2; k++) {
        await proc.waitEvent((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId && ev.retry === k, 90_000);
        await proc.waitExit(30_000);
        proc = spawnWorker(e, { env: {} });
        procs.push(proc);
      }
      const state = await waitFor(async () => {
        const row = await itemRow(e, itemId);
        return row !== null && ['completed', 'failed', 'cancelled'].includes(row.state) ? row.state : null;
      }, { timeoutMs: 120_000, intervalMs: 500 });
      expect(state).toBe('completed');
    } finally {
      for (const p of procs) if (p.exit === null) p.signal('SIGKILL');
    }
  }, TIMEOUT);
});
