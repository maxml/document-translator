import {
  enqueueUnit,
  itemRow,
  seedUnitJob,
  setupWorkerEnv,
  spawnWorker,
  teardownWorkerEnv,
  unitRow,
  type WorkerEnv,
} from './test/worker-helpers';

const TOLERANCE_MS = 2500;
const MIN_DELAY_MS = 5000;

describe('A1 kill', () => {
  let env: WorkerEnv | undefined;

  afterEach(async () => {
    await teardownWorkerEnv(env);
    env = undefined;
  });

  test('an item held by a killed worker is fetched again within the stated bound', async () => {
    env = await setupWorkerEnv();
    const { QUEUE_EXPIRY_S, QUEUE_SUPERVISION_INTERVAL_S } = env.deadlines.base;
    const bound = (QUEUE_EXPIRY_S + QUEUE_SUPERVISION_INTERVAL_S) * 1000;
    const seed = await seedUnitJob(env);

    let holder = spawnWorker(env);
    await holder.waitReady();
    const itemId = await enqueueUnit(env, seed, 0, { mode: 'hold' });
    await holder.waitEvent((e) => e.ev === 'HANDLE' && e.itemId === itemId && e.retry === 0);
    let other = spawnWorker(env);
    await other.waitReady();

    for (let round = 1; round <= 3; round++) {
      const t0 = Date.now();
      holder.signal('SIGKILL');
      const gone = await holder.waitExit(10_000);
      expect(gone.signal).toBe('SIGKILL');
      const event = await other.waitEvent(
        (e) => e.ev === 'HANDLE' && e.itemId === itemId && e.retry === round,
        // Wait far past the bound so a slow refetch is caught by the delay assertion below
        // (the behaviour), not by this wait timing out.
        bound * 10 + 15_000,
      );
      const delay = event.at - t0;
      expect(delay).toBeLessThanOrEqual(bound + TOLERANCE_MS);
      // Not before the heartbeat window has passed.
      expect(delay).toBeGreaterThan(MIN_DELAY_MS);
      const row = await itemRow(env, itemId);
      expect(row).toMatchObject({ state: 'active', retry_count: round });
      holder = other;
      if (round < 3) {
        other = spawnWorker(env);
        await other.waitReady();
      }
    }

    // A kill is a delivery, not a failure.
    const unit = await unitRow(env, seed.unitIds[0] as string);
    expect(unit).toMatchObject({ failure_count: 0, delivery_count: 4 });
  }, 300_000);
});
