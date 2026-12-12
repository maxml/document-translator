import {
  WorkerEnv,
  setupWorkerEnv,
  teardownWorkerEnv,
  sleep,
  waitFor,
  spawnWorker,
  seedUnitJob,
  enqueueUnit,
  itemRow,
  unitRow,
  openGate,
} from './test/worker-helpers';

let env: WorkerEnv | undefined;

afterEach(async () => {
  await teardownWorkerEnv(env);
  env = undefined;
});

test(
  'a handler alive for three times the expiry is delivered once and the item reader follows its holder and names the active attempt after a re-delivery',
  async () => {
    env = await setupWorkerEnv();
    const expiryMs = env.deadlines.base.QUEUE_EXPIRY_S * 1000;
    const a = spawnWorker(env);
    await a.waitReady();
    const seed = await seedUnitJob(env);
    const unitId = seed.unitIds[0];
    const itemId = await enqueueUnit(env, seed, 0, { mode: 'hold', deadlineS: 120 });
    await a.waitEvent((event) => event.ev === 'HANDLE' && event.itemId === itemId);

    const { createItemReader } = require('../../../../packages/queue/src/liveness');
    const reader = createItemReader({ db: env.app, deadlines: env.deadlines });
    expect(await reader.read(itemId)).toMatchObject({
      state: 'active',
      activeAttempt: 0,
      live: true,
    });

    const start = Date.now();
    while (Date.now() - start < 3 * expiryMs + 2000) {
      await sleep(1500);
      expect(await reader.read(itemId)).toMatchObject({
        state: 'active',
        activeAttempt: 0,
        live: true,
      });
      expect(await itemRow(env, itemId)).toMatchObject({ state: 'active', retry_count: 0 });
    }
    expect(a.events.filter((event) => event.ev === 'HANDLE' && event.itemId === itemId)).toHaveLength(1);
    const heldUnit = await unitRow(env, unitId);
    expect(heldUnit).toMatchObject({ delivery_count: 1, failure_count: 0 });

    const b = spawnWorker(env);
    await b.waitReady();
    const t0 = Date.now();
    a.signal('SIGKILL');
    await a.waitExit();
    const notLive = await waitFor(
      async () => {
        const reading = await reader.read(itemId);
        return reading?.live === false ? reading : null;
      },
      { timeoutMs: expiryMs, intervalMs: 400 },
    );
    expect(Date.now() - t0).toBeLessThanOrEqual(expiryMs);
    expect(notLive).toMatchObject({ state: 'active', live: false });

    await b.waitEvent(
      (event) => event.ev === 'HANDLE' && event.itemId === itemId && event.retry === 1,
      60_000,
    );
    const redelivered = await waitFor(
      async () => {
        const reading = await reader.read(itemId);
        return reading?.state === 'active' &&
          reading.activeAttempt === 1 &&
          reading.live
          ? reading
          : null;
      },
      { timeoutMs: 20_000, intervalMs: 400 },
    );
    expect(redelivered).toMatchObject({ state: 'active', activeAttempt: 1, live: true });
    expect(await reader.read('00000000-0000-4000-8000-000000000000')).toBeNull();

    await openGate(env, 'release.' + unitId);
    await b.waitEvent((event) => event.ev === 'DONE' && event.itemId === itemId);
    const completed = await waitFor(
      async () => {
        const reading = await reader.read(itemId);
        return reading?.state === 'completed' ? reading : null;
      },
      { timeoutMs: 20_000, intervalMs: 400 },
    );
    expect(completed).toMatchObject({ state: 'completed', activeAttempt: null, live: false });
    const doneUnit = await unitRow(env, unitId);
    expect(doneUnit).toMatchObject({ state: 'done', delivery_count: 2, failure_count: 0 });
  },
  300_000,
);

test(
  'the reader keeps a queued item not live',
  async () => {
    env = await setupWorkerEnv();
    const worker = spawnWorker(env);
    await worker.waitReady();
    worker.signal('SIGKILL');
    await worker.waitExit();
    const seed = await seedUnitJob(env);
    const itemId = await enqueueUnit(env, seed, 0, { mode: 'hold' });

    const { createItemReader } = require('../../../../packages/queue/src/liveness');
    const reader = createItemReader({ db: env.app, deadlines: env.deadlines });
    expect(await reader.read(itemId)).toMatchObject({
      state: 'created',
      activeAttempt: null,
      live: false,
    });
  },
  300_000,
);

test('the queue package exposes the reader through a liveness subpath', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const packageJson = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../../../packages/queue/package.json'), 'utf8'),
  ) as { exports: Record<string, unknown> };
  // Every runtime package is built to dist; the subpath points at the built reader.
  expect(packageJson.exports['./liveness']).toMatchObject({ default: './dist/liveness/index.js' });
  expect(packageJson.exports['.']).toMatchObject({ default: './dist/index.js' });
});
