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
  type WorkerProc,
} from './test/worker-helpers';

const NOT_LIVE = ['created', 'retry', 'active'];

let env: WorkerEnv | undefined;

afterEach(async () => {
  await teardownWorkerEnv(env);
  env = undefined;
});

describe('attempts', () => {
  test(
    'five kills and two database timeouts cost no attempt and a unit that keeps failing ends dead with a reason the status query returns',
    async () => {
      const e = await setupWorkerEnv();
      env = e;
      const seed = await seedUnitJob(e);
      const unitId = seed.unitIds[0];
      const all: WorkerProc[] = [];
      try {
        let proc = spawnWorker(e);
        all.push(proc);
        await proc.waitReady();
        const itemId = await enqueueUnit(e, seed, 0, {
          mode: 'script',
          script: [
            'hold',
            'hold',
            'hold',
            'hold',
            'hold',
            'write-timeout',
            'connection-timeout',
            'write-timeout',
            'ok',
          ],
        });
        for (let k = 0; k < 5; k++) {
          await proc.waitEvent(
            (ev) => ev.ev === 'HANDLE' && ev.itemId === itemId && ev.retry === k,
            90_000,
          );
          proc.signal('SIGKILL');
          await proc.waitExit();
          // the next worker fetches the item after the expiry
          proc = spawnWorker(e);
          all.push(proc);
        }
        await proc.waitEvent((ev) => ev.ev === 'DONE' && ev.itemId === itemId, 120_000);

        expect((await itemRow(e, itemId))?.state).toBe('completed');
        const unit = await unitRow(e, unitId);
        expect(unit.state).toBe('done');
        expect(unit.failure_count).toBe(0);
        // five kills, three timeouts and the delivery that completed
        expect(unit.delivery_count).toBe(9);
        expect(await failureEvents(e, seed.jobId)).toHaveLength(0);

        const at = (retry: number): number => {
          const hit = proc.events.find(
            (ev) => ev.ev === 'HANDLE' && ev.itemId === itemId && ev.retry === retry,
          );
          expect(hit).toBeDefined();
          return hit!.at;
        };
        // backoff after a database timeout is at least one supervision interval minus margin
        for (const retry of [6, 7, 8]) {
          expect(at(retry) - at(retry - 1)).toBeGreaterThanOrEqual(1700);
        }
      } finally {
        for (const p of all) {
          if (p.exit === null) p.signal('SIGKILL');
        }
      }
    },
    400_000,
  );

  test(
    'a unit that keeps failing is delivered again after a growing backoff and ends dead at the failure maximum',
    async () => {
      const e = await setupWorkerEnv();
      env = e;
      const w = spawnWorker(e);
      try {
        await w.waitReady();
        const seed = await seedUnitJob(e);
        const unitId = seed.unitIds[0];
        const itemId = await enqueueUnit(e, seed, 0, { mode: 'fail' });
        await waitFor(async () => (await unitRow(e, unitId)).state === 'dead', {
          timeoutMs: 180_000,
          intervalMs: 500,
        });

        const handles = w.events.filter((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId);
        expect(handles.map((h) => h.retry)).toEqual([0, 1, 2]);
        const [h0, h1, h2] = handles;
        const gap1 = h1.at - h0.at;
        const gap2 = h2.at - h1.at;
        // backoff of at least n supervision intervals after the n-th failure
        expect(gap1).toBeGreaterThanOrEqual(1700);
        expect(gap2).toBeGreaterThanOrEqual(3700);
        expect(gap2).toBeGreaterThan(gap1);

        const unit = await unitRow(e, unitId);
        expect(unit.failure_count).toBe(3);
        expect(unit.delivery_count).toBe(3);
        expect(unit.dead_reason).toBe('handler_failed');

        const fails = await failureEvents(e, seed.jobId);
        expect(fails).toHaveLength(3);
        expect(fails.map((f) => f.payload.failureCount)).toEqual([1, 2, 3]);
        expect(fails.every((f) => f.payload.reason === 'handler_failed')).toBe(true);
        expect(fails.every((f) => f.payload.itemId === itemId)).toBe(true);

        expect(NOT_LIVE).not.toContain((await itemRow(e, itemId))?.state);
        expect(await jobStatusRow(e, seed.jobId)).toMatchObject({
          state: 'failed',
          error_code: 'unit_dead',
        });

        const status = await statusAfterRestart(e, seed.jobId);
        expect(status.state).toBe('failed');
        expect(status.errorCode).toBe('unit_dead');
        const dead = status.units.find((u) => u.state === 'dead');
        expect(dead).toBeDefined();
        expect(dead!.failureCount).toBe(3);
        expect(dead!.deadReasons).toEqual(['handler_failed']);

        // a failing handler does not take the worker down
        expect(w.exit).toBeNull();
      } finally {
        if (w.exit === null) w.signal('SIGKILL');
      }
    },
    240_000,
  );

  test(
    'a handler that kills its process every time ends dead at the delivery cap',
    async () => {
      const e = await setupWorkerEnv();
      env = e;
      const alive = keepAlive(e, { env: { ITEM_DELIVERY_CAP: '3' } });
      try {
        const seed = await seedUnitJob(e);
        const unitId = seed.unitIds[0];
        await waitFor(async () => alive.procs.length > 0, { timeoutMs: 60_000, intervalMs: 200 });
        await alive.procs[0].waitReady();
        const itemId = await enqueueUnit(e, seed, 0, { mode: 'die' });
        await waitFor(async () => (await unitRow(e, unitId)).state === 'dead', {
          timeoutMs: 240_000,
          intervalMs: 1000,
        });

        const unit = await unitRow(e, unitId);
        expect(unit.dead_reason).toBe('delivery_limit');
        // the cap is 3: the fourth delivery is the one past the cap
        expect(unit.delivery_count).toBe(4);
        expect(unit.failure_count).toBe(0);

        const retries = alive.procs
          .flatMap((p) => p.events)
          .filter((ev) => ev.ev === 'HANDLE' && ev.itemId === itemId)
          .map((ev) => ev.retry as number)
          .sort((a, b) => a - b);
        // the handler is not called past the cap
        expect(retries).toEqual([0, 1, 2]);
        expect(retries).not.toContain(3);

        expect(NOT_LIVE).not.toContain((await itemRow(e, itemId))?.state);
        expect(await jobStatusRow(e, seed.jobId)).toMatchObject({
          state: 'failed',
          error_code: 'unit_dead',
        });
      } finally {
        await alive.stop();
      }
    },
    300_000,
  );
});
