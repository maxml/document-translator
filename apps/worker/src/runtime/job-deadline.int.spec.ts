import {
  WorkerEnv,
  WorkerProc,
  blockRows,
  enqueueUnit,
  itemRow,
  jobStatusRow,
  seedUnitJob,
  setupWorkerEnv,
  spawnWorker,
  statusAfterRestart,
  teardownWorkerEnv,
  waitFor,
} from './test/worker-helpers';

let env: WorkerEnv | undefined;

afterEach(async () => {
  await teardownWorkerEnv(env);
  env = undefined;
});

test(
  'a job whose only item is held by a live handler in a second worker process is failed with job_deadline_exceeded once its deadline passes, that handler sees its signal within one heartbeat interval and its next write is refused with nothing committed, the status query returns the code after a restart, a job that finished in time is left alone',
  async () => {
    env = await setupWorkerEnv();
    const current = env;
    // Workers first: their start-up takes longer than the deadline below.
    const w1 = spawnWorker(current);
    const w2 = spawnWorker(current);
    await Promise.all([w1.waitReady(), w2.waitReady()]);
    const deadlineAt = new Date(Date.now() + 9000);
    const seed = await seedUnitJob(current, { deadlineAt, units: 2 });
    const done = await seedUnitJob(current, {
      state: 'succeeded',
      deadlineAt: new Date(Date.now() - 60_000),
    });
    const far = await seedUnitJob(current, {
      deadlineAt: new Date(Date.now() + 3_600_000),
    });
    const countEvents = async (jobId: string) => {
      const result = await current.admin.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM job_events WHERE job_id = $1',
        [jobId],
      );
      return result.rows[0]?.n ?? 0;
    };
    const eventsDone = await countEvents(done.jobId);

    const itemId = await enqueueUnit(current, seed, 0, {
      mode: 'hold',
      writeAfterSignal: true,
      documentId: seed.documentId,
    });
    const handled = (worker: WorkerProc) =>
      worker.events.some((event) => event.ev === 'HANDLE' && event.itemId === itemId);
    const holder = await waitFor(
      () => [w1, w2].find(handled),
      { timeoutMs: 15_000, intervalMs: 100 },
    );
    if (!holder) throw new Error('No worker handled the held item');

    await waitFor(
      async () => (await jobStatusRow(current, seed.jobId)).state === 'failed',
      {
        timeoutMs: 30_000,
        intervalMs: 250,
      },
    );
    const failedAt = Date.now();
    expect(failedAt).toBeLessThanOrEqual(deadlineAt.getTime() + 2000 + 3000);
    expect((await jobStatusRow(current, seed.jobId)).error_code).toBe(
      'job_deadline_exceeded',
    );

    const sig = await holder.waitEvent(
      (event) => event.ev === 'SIGNAL' && event.itemId === itemId,
      15_000,
    );
    expect(sig.at - failedAt).toBeLessThanOrEqual(3000 + 1500);
    const refused = await holder.waitEvent(
      (event) => event.ev === 'WRITE_REFUSED' && event.itemId === itemId,
      15_000,
    );
    expect(refused.code).toBe('stale_attempt');
    expect((await blockRows(current, seed.documentId)).length).toBe(0);

    await waitFor(
      async () => (await itemRow(current, itemId))?.state === 'completed',
      { timeoutMs: 15_000 },
    );
    const late = await enqueueUnit(current, seed, 1, { mode: 'ok' });
    await waitFor(
      async () => (await itemRow(current, late))?.state === 'completed',
      { timeoutMs: 30_000 },
    );
    expect(w1.events.some((event) => event.ev === 'HANDLE' && event.itemId === late)).toBe(
      false,
    );
    expect(w2.events.some((event) => event.ev === 'HANDLE' && event.itemId === late)).toBe(
      false,
    );

    const status = await statusAfterRestart(current, seed.jobId);
    expect(status.state).toBe('failed');
    expect(status.errorCode).toBe('job_deadline_exceeded');

    expect(await jobStatusRow(current, done.jobId)).toEqual({
      state: 'succeeded',
      error_code: null,
    });
    expect(await countEvents(done.jobId)).toBe(eventsDone);
    expect((await jobStatusRow(current, far.jobId)).state).toBe('running');
  },
  180_000,
);

test(
  'a job accepted before the table was changed is judged by the deadline stored on its row',
  async () => {
    env = await setupWorkerEnv();
    const current = env;
    const worker = spawnWorker(current, {
      env: { PDF_PER_PAGE_S: '100' },
    });
    await worker.waitReady();
    const deadlineAt = new Date(Date.now() + 8000);
    const seed = await seedUnitJob(current, { deadlineAt });
    const far = await seedUnitJob(current, {
      deadlineAt: new Date(Date.now() + 3_600_000),
    });

    await waitFor(
      async () => (await jobStatusRow(current, seed.jobId)).state === 'failed',
      {
        timeoutMs: 40_000,
        intervalMs: 250,
      },
    );
    const observedAt = Date.now();
    expect((await jobStatusRow(current, seed.jobId)).error_code).toBe(
      'job_deadline_exceeded',
    );
    expect(observedAt).toBeLessThanOrEqual(deadlineAt.getTime() + 2000 + 3000);
    expect((await jobStatusRow(current, far.jobId)).state).toBe('running');
  },
  180_000,
);
