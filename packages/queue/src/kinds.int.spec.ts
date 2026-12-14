import { setupQueueEnv, teardownQueueEnv, fixtureHandlers, queueModule, seedJob, enqueueIn, enqueueUnit, itemRows, errCode, race, completeItem, fetchHeld } from '../test/queue-helpers';

async function rejection(promise: Promise<unknown>): Promise<any> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('Expected promise to reject');
}

describe('queue item kinds', () => {
  let env: any;

  beforeAll(async () => {
    env = await setupQueueEnv({
      kinds: ['prepare', 'unit', 'finalize', 'zz-fixture-kind'],
    });
  });

  afterAll(async () => {
    await teardownQueueEnv(env);
  });

  test('a kind added by a handler is accepted without an edit to the package', async () => {
    const { jobId } = await seedJob(env);
    const result = await enqueueIn(env, {
      kind: 'zz-fixture-kind',
      data: { jobId },
    });

    expect(result.created).toBe(true);
    expect(typeof result.itemId).toBe('string');
    const rows = await itemRows(env, 'zz-fixture-kind');
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(result.itemId);
  });

  test('a kind that no handler registered is refused and writes nothing', async () => {
    const { jobId } = await seedJob(env);
    const error = await rejection(
      enqueueIn(env, { kind: 'zz-unregistered', data: { jobId } }),
    );
    expect(errCode(error)).toBe('unknown_kind');
    const result = await env.admin.query(
      "SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'zz-unregistered'",
    );
    expect(result.rows[0].n).toBe(0);
  });

  test('a unit item names exactly one unit and one stage', async () => {
    const seed = await seedJob(env);
    const invalid: any[] = [
      { jobId: seed.jobId, unitId: seed.unitIds[0] },
      { jobId: seed.jobId, stage: 'translate' },
      { unitId: seed.unitIds[0], stage: 'translate' },
      { jobId: seed.jobId, unitId: [seed.unitIds[0]], stage: 'translate' },
      { jobId: seed.jobId, unitId: seed.unitIds[0], stage: '' },
      { jobId: seed.jobId, unitId: seed.unitIds[0], stage: 7 },
    ];
    for (const data of invalid) {
      const error = await rejection(enqueueIn(env, { kind: 'unit', data }));
      expect(errCode(error)).toBe('invalid_item');
    }
    expect(await itemRows(env, 'unit', seed.jobId)).toHaveLength(0);
    const result = await enqueueIn(env, {
      kind: 'unit',
      data: { jobId: seed.jobId, unitId: seed.unitIds[0], stage: 'translate' },
    });
    expect(result.created).toBe(true);
    expect(await itemRows(env, 'unit', seed.jobId)).toHaveLength(1);
  });

  test('the same unit and stage enqueued twice keep one item', async () => {
    const seed = await seedJob(env);
    const first = await enqueueUnit(env, seed, 0);
    const second = await enqueueUnit(env, seed, 0);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.itemId).toBeNull();
    const rows = (await itemRows(env, 'unit', seed.jobId)).filter(
      (row: any) => row.data.unitId === seed.unitIds[0],
    );
    expect(rows).toHaveLength(1);
  });

  test('another stage of the same unit and another unit are other items', async () => {
    const seed = await seedJob(env, { units: 2 });
    await enqueueUnit(env, seed, 0, 'translate');
    await enqueueUnit(env, seed, 0, 'improve');
    await enqueueUnit(env, seed, 1, 'translate');
    const rows = await itemRows(env, 'unit', seed.jobId);
    expect(rows).toHaveLength(3);
  });

  test('concurrent enqueues of one unit and stage keep one item', async () => {
    const seed = await seedJob(env, { units: 3 });
    for (let round = 0; round < 3; round += 1) {
      const results = await race(10, () => enqueueUnit(env, seed, round));
      expect(results.every((result) => result.status === 'fulfilled')).toBe(true);
      expect(
        results.filter(
          (result) => result.status === 'fulfilled' && result.value.created,
        ),
      ).toHaveLength(1);
      const rows = (await itemRows(env, 'unit', seed.jobId)).filter(
        (row: any) => row.data.unitId === seed.unitIds[round],
      );
      expect(rows).toHaveLength(1);
    }
  });

  test('prepare and finalize items exist once per job', async () => {
    const seed = await seedJob(env);
    const firstPrepare = await enqueueIn(env, {
      kind: 'prepare',
      data: { jobId: seed.jobId },
    });
    const secondPrepare = await enqueueIn(env, {
      kind: 'prepare',
      data: { jobId: seed.jobId },
    });
    expect(firstPrepare.created).toBe(true);
    expect(secondPrepare.created).toBe(false);
    expect(await itemRows(env, 'prepare', seed.jobId)).toHaveLength(1);

    // Conductor decision: finalize is created only by the finisher path (the completion of the last unit).
    const finish = async (units: number) => {
      await env.admin.query("DELETE FROM pgboss.job WHERE name = 'unit'"); // items of earlier tests would be fetched first
      const job = await seedJob(env, { units, unitsComplete: true });
      for (let i = 0; i < units; i += 1) await enqueueUnit(env, job, i);
      for (let i = 0; i < units; i += 1) await completeItem(env, await fetchHeld(env, 'unit'));
      return job;
    };
    const finished = await finish(2);
    const finalizeRows = await itemRows(env, 'finalize', finished.jobId);
    expect(finalizeRows).toHaveLength(1);
    expect(finalizeRows[0].singleton_key).toBe(finished.jobId);

    const otherJob = await finish(1);
    expect(await itemRows(env, 'finalize', otherJob.jobId)).toHaveLength(1);
    expect(await itemRows(env, 'finalize', finished.jobId)).toHaveLength(1);

    // A public enqueue of finalize is refused and adds nothing.
    await rejection(enqueueIn(env, { kind: 'finalize', data: { jobId: finished.jobId } }));
    await rejection(enqueueIn(env, { kind: 'finalize', data: { jobId: (await seedJob(env)).jobId } }));
    expect(await itemRows(env, 'finalize', finished.jobId)).toHaveLength(1);
  });
});

describe('handler-derived kind registry', () => {
  let env: any;

  beforeAll(async () => {
    env = await setupQueueEnv({ kinds: ['zz-only'] });
  });

  afterAll(async () => {
    await teardownQueueEnv(env);
  });

  test('the unit kind is refused when no handler registered it', async () => {
    const seed = await seedJob(env);
    const error = await rejection(
      enqueueIn(env, {
        kind: 'unit',
        data: {
          jobId: seed.jobId,
          unitId: seed.unitIds[0],
          stage: 'translate',
        },
      }),
    );
    expect(errCode(error)).toBe('unknown_kind');
    const accepted = await enqueueIn(env, {
      kind: 'zz-only',
      data: { jobId: seed.jobId },
    });
    expect(accepted.created).toBe(true);
  });
});

describe('duplicate handler kinds', () => {
  let env: any;

  beforeAll(async () => {
    env = await setupQueueEnv({ start: false, kinds: ['unit'] });
  });

  afterAll(async () => {
    await teardownQueueEnv(env);
  });

  test('two handlers that export one kind stop the start with both named', async () => {
    const dup = [
      ...fixtureHandlers(['unit']),
      {
        id: 'second',
        path: 'apps/worker/src/second/handler.ts',
        module: {
          kind: 'unit',
          deadline: 30,
          handle: async () => undefined,
        },
      },
    ];
    const queue: any = queueModule().createQueue({
      db: env.app,
      databaseUrl: env.db.appUrl,
      handlers: dup,
      deadlines: env.deadlines,
    });
    try {
      const error = await rejection(queue.start({ work: false }));
      expect(errCode(error)).toBe('duplicate_kind');
      expect(error.paths).toEqual([
        'apps/worker/src/second/handler.ts',
        'apps/worker/src/unit/handler.ts',
      ]);
    } finally {
      await queue.stop().catch(() => undefined);
    }
  });

  test('distinct kinds start', async () => {
    const dup = [
      ...fixtureHandlers(['unit']),
      {
        id: 'second',
        path: 'apps/worker/src/second/handler.ts',
        module: {
          kind: 'zz-other',
          deadline: 30,
          handle: async () => undefined,
        },
      },
    ];
    const queue: any = queueModule().createQueue({
      db: env.app,
      databaseUrl: env.db.appUrl,
      handlers: dup,
      deadlines: env.deadlines,
    });
    try {
      await queue.start({ work: false });
    } finally {
      await queue.stop().catch(() => undefined);
    }
  });
});