import {
  enqueueUnit,
  failureEvents,
  openGate,
  seedUnitJob,
  setupWorkerEnv,
  spawnWorker,
  teardownWorkerEnv,
  unitRow,
  waitFor,
  type WorkerEnv,
} from './test/worker-helpers';

const OPTS = { env: { QUEUE_EXPIRY_S: '20' } };
const TIMEOUT = 180_000;

let env: WorkerEnv | undefined;
afterEach(async () => {
  await teardownWorkerEnv(env);
  env = undefined;
});

async function startWorker(e: WorkerEnv) {
  const w = await spawnWorker(e, OPTS);
  await w.waitReady();
  return w;
}

describe('sigterm releases the item in hand and the next fetch gets it at once', () => {
  test('sigterm releases the item in hand and the next fetch gets it at once', async () => {
    const e = await setupWorkerEnv();
    env = e;
    const seed = await seedUnitJob(e, { units: 2 });
    const unitId = seed.unitIds[0];
    const a = await startWorker(e);
    const itemId = await enqueueUnit(e, seed, 0, { mode: 'hold' });
    await a.waitEvent((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId);
    const b = await startWorker(e);
    const t0 = Date.now();
    a.signal('SIGTERM');
    const second = await enqueueUnit(e, seed, 1, { mode: 'ok' });
    const gone = await a.waitExit(15_000);
    expect(gone.code).toBe(0);
    expect(gone.signal).toBeNull();
    expect(gone.at - t0).toBeLessThanOrEqual(6500);
    const handled = await b.waitEvent(
      (ev) => ev.ev === 'HANDLE' && ev.itemId === itemId && ev.retry === 1,
      40_000,
    );
    expect(handled.at - t0).toBeLessThan(12_000);
    expect(a.events.filter((ev) => ev.ev === 'HANDLE' && ev.itemId === second)).toEqual([]);
    const unit = await unitRow(e, unitId);
    expect(unit.failure_count).toBe(0);
    expect(unit.delivery_count).toBe(2);
    expect(await failureEvents(e, seed.jobId)).toEqual([]);
    await openGate(e, 'release.' + unitId);
    await b.waitEvent((ev) => ev.ev === 'DONE' && ev.itemId === itemId, 30_000);
  }, TIMEOUT);

  test('a handler that ignores the signal is released at the end of the grace period', async () => {
    const e = await setupWorkerEnv();
    env = e;
    const seed = await seedUnitJob(e, { units: 1 });
    const unitId = seed.unitIds[0];
    const a = await startWorker(e);
    const itemId = await enqueueUnit(e, seed, 0, { mode: 'ignore' });
    await a.waitEvent((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId);
    const b = await startWorker(e);
    const t0 = Date.now();
    a.signal('SIGTERM');
    const gone = await a.waitExit(15_000);
    expect(gone.code).toBe(0);
    // The runtime waits the shutdown window (grace period minus the release margin), then
    // releases, so the exit comes before the container's kill at the end of the grace period.
    const windowMs = e.deadlines.shutdownWindowS * 1000;
    expect(windowMs).toBeGreaterThan(0);
    expect(gone.at - t0).toBeLessThan(e.deadlines.base.STOP_GRACE_PERIOD_S * 1000);
    expect(gone.at - t0).toBeGreaterThanOrEqual(windowMs - 200);
    const handled = await b.waitEvent(
      (ev) => ev.ev === 'HANDLE' && ev.itemId === itemId && ev.retry === 1,
      40_000,
    );
    expect(handled.at - t0).toBeLessThan(12_000);
    const unit = await unitRow(e, unitId);
    expect(unit.failure_count).toBe(0);
    expect(unit.delivery_count).toBe(2);
    expect(await failureEvents(e, seed.jobId)).toEqual([]);
  }, TIMEOUT);

  test('an item that its worker released is not a failure even after several stops', async () => {
    const e = await setupWorkerEnv();
    env = e;
    const seed = await seedUnitJob(e, { units: 1 });
    const unitId = seed.unitIds[0];
    const a = await startWorker(e);
    const itemId = await enqueueUnit(e, seed, 0, { mode: 'hold' });
    await a.waitEvent((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId);
    const b = await startWorker(e);
    a.signal('SIGTERM');
    await b.waitEvent((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId && ev.retry === 1, 40_000);
    const c = await startWorker(e);
    b.signal('SIGTERM');
    await c.waitEvent((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId && ev.retry === 2, 40_000);
    expect((await a.waitExit(15_000)).code).toBe(0);
    expect((await b.waitExit(15_000)).code).toBe(0);
    const unit = await unitRow(e, unitId);
    expect(unit.failure_count).toBe(0);
    expect(unit.delivery_count).toBe(3);
    await openGate(e, 'release.' + unitId);
    await c.waitEvent((ev) => ev.ev === 'DONE' && ev.itemId === itemId, 30_000);
    const state = await waitFor(async () => {
      const row = await unitRow(e, unitId);
      return row.state === 'done' ? row.state : undefined;
    }, { timeoutMs: 20_000 });
    expect(state).toBe('done');
  }, TIMEOUT);
});
