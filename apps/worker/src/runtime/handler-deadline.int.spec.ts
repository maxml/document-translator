import {
  enqueueUnit,
  failureEvents,
  itemRow,
  jobStatusRow,
  keepAlive,
  seedUnitJob,
  setupWorkerEnv,
  spawnWorker,
  statusAfterRestart,
  teardownWorkerEnv,
  unitRow,
  waitFor,
  type WorkerEnv,
} from './test/worker-helpers';

let env: WorkerEnv | undefined;
afterEach(async () => {
  await teardownWorkerEnv(env);
  env = undefined;
});

const OPTS = { env: { UNIT_FAILURE_MAX: '2' } };

describe('a handler that honours the signal and one that ignores it while its heartbeat stays fresh are both ended at the deadline with handler_deadline_exceeded counted as a failure, and the unit ends dead at the failure maximum', () => {
  test('a handler that honours the signal', async () => {
    const e = await setupWorkerEnv();
    env = e;
    const w = spawnWorker(e, OPTS);
    await w.waitReady();
    const seed = await seedUnitJob(e);
    const unitId = seed.unitIds[0];
    const itemId = await enqueueUnit(e, seed, 0, { mode: 'hold', deadlineS: 6 });
    const handle = await w.waitEvent((x) => x.ev === 'HANDLE' && x.itemId === itemId && x.retry === 0);
    const sig = await w.waitEvent((x) => x.ev === 'SIGNAL' && x.itemId === itemId && x.retry === 0, 30_000);
    expect(sig.at - handle.at).toBeGreaterThanOrEqual(5500);
    expect(sig.at - handle.at).toBeLessThanOrEqual(8500);
    await waitFor(async () => (await unitRow(e, unitId)).failure_count === 1, { timeoutMs: 15_000 });
    const events = await failureEvents(e, seed.jobId);
    expect(events[0].payload.reason).toBe('handler_deadline_exceeded');
    expect(events[0].payload.failureCount).toBe(1);
    expect(w.exit).toBeNull();
    const second = await w.waitEvent((x) => x.ev === 'HANDLE' && x.itemId === itemId && x.retry === 1, 60_000);
    expect(second.at - handle.at).toBeGreaterThanOrEqual(2000 + 5500);
    await waitFor(async () => (await unitRow(e, unitId)).state === 'dead', { timeoutMs: 60_000 });
    const unit = await unitRow(e, unitId);
    expect(unit.failure_count).toBe(2);
    expect(unit.dead_reason).toBe('handler_deadline_exceeded');
    const item = await itemRow(e, itemId);
    expect(item).not.toBeNull();
    expect(['created', 'retry', 'active']).not.toContain(item?.state);
    expect(await jobStatusRow(e, seed.jobId)).toMatchObject({ state: 'failed', error_code: 'unit_dead' });
    const status = await statusAfterRestart(e, seed.jobId);
    expect(status.errorCode).toBe('unit_dead');
    expect(status.units.find((u) => u.state === 'dead')?.deadReasons).toEqual(['handler_deadline_exceeded']);
    expect(w.exit).toBeNull();
  }, 240_000);

  test('a handler that ignores the signal', async () => {
    const e = await setupWorkerEnv();
    env = e;
    const alive = keepAlive(e, OPTS);
    try {
      const first = alive.procs[0];
      await first.waitReady();
      const seed = await seedUnitJob(e);
      const unitId = seed.unitIds[0];
      const itemId = await enqueueUnit(e, seed, 0, { mode: 'ignore', deadlineS: 6 });
      const handle = await first.waitEvent((x) => x.ev === 'HANDLE' && x.itemId === itemId && x.retry === 0);
      const sig = await first.waitEvent((x) => x.ev === 'SIGNAL' && x.itemId === itemId && x.retry === 0, 30_000);
      expect(sig.at - handle.at).toBeGreaterThanOrEqual(5500);
      expect(sig.at - handle.at).toBeLessThanOrEqual(8500);
      const gone = await first.waitExit(30_000);
      expect(first.signalledByTest).toBeNull();
      expect(gone.code).not.toBe(0);
      expect(gone.at - sig.at).toBeGreaterThanOrEqual(3000);
      expect(gone.at - sig.at).toBeLessThanOrEqual(9000);
      expect((await unitRow(e, unitId)).failure_count).toBe(1);
      const events = await failureEvents(e, seed.jobId);
      expect(events[0].payload.reason).toBe('handler_deadline_exceeded');
      const seen = (ev: string, retry: number) => alive.procs.flatMap((p) => p.events).some((x) => x.ev === ev && x.itemId === itemId && x.retry === retry);
      await waitFor(async () => seen('HANDLE', 1), { timeoutMs: 90_000 });
      await waitFor(async () => seen('SIGNAL', 1), { timeoutMs: 30_000 });
      await waitFor(async () => (await unitRow(e, unitId)).state === 'dead', { timeoutMs: 120_000 });
      const unit = await unitRow(e, unitId);
      expect(unit.failure_count).toBe(2);
      expect(unit.dead_reason).toBe('handler_deadline_exceeded');
      expect(await jobStatusRow(e, seed.jobId)).toMatchObject({ state: 'failed', error_code: 'unit_dead' });
      const status = await statusAfterRestart(e, seed.jobId);
      expect(status.units.find((u) => u.state === 'dead')?.deadReasons).toEqual(['handler_deadline_exceeded']);
    } finally {
      await alive.stop();
    }
  }, 240_000);
});
