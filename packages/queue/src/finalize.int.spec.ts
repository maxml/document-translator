import {
  setupQueueEnv, teardownQueueEnv, seedJob, enqueueUnit, itemRows,
  fetchHeld, completeItem, unitState, race,
} from '../test/queue-helpers';

class Rollback extends Error {}

let env: any;
beforeAll(async () => {
  env = await setupQueueEnv();
});
afterAll(async () => {
  await teardownQueueEnv(env);
});

async function fetchAll(e: any, kind: string): Promise<any[]> {
  const out: any[] = [];
  for (;;) {
    const h = await e.queue.fetch(kind);
    if (!h) return out;
    out.push(h);
  }
}
const finalizeRows = (e: any, jobId: string) => itemRows(e, 'finalize', jobId);
const heldFor = (held: any[], unitId: string, stage: string) =>
  held.find((h) => h.data.unitId === unitId && h.data.stage === stage);
async function prepare(units: number, unitsComplete: boolean) {
  const seed = await seedJob(env, { units, unitsComplete });
  for (let i = 0; i < units; i++) await enqueueUnit(env, seed, i);
  return seed;
}

test('completing a unit while another unit is unfinished enqueues nothing', async () => {
  const seed = await prepare(2, true);
  const held = await fetchAll(env, 'unit');
  expect(held).toHaveLength(2);
  const r = await completeItem(env, heldFor(held, seed.unitIds[0], 'translate'));
  expect(r.finalizeEnqueued).toBe(false);
  expect(await finalizeRows(env, seed.jobId)).toHaveLength(0);
  expect(await unitState(env, seed.unitIds[0])).toBe('done');
  expect(await unitState(env, seed.unitIds[1])).toBe('pending');
});

test('completing every unit written so far while the document is not marked units_complete enqueues nothing', async () => {
  const seed = await prepare(2, false);
  const held = await fetchAll(env, 'unit');
  const results: any[] = [];
  for (const id of seed.unitIds) results.push(await completeItem(env, heldFor(held, id, 'translate')));
  expect(results.map((r: any) => r.finalizeEnqueued)).toEqual([false, false]);
  expect(await finalizeRows(env, seed.jobId)).toHaveLength(0);
});

test('the last completion of a marked document enqueues one finalize item keyed by the job id', async () => {
  const seed = await prepare(2, true);
  const held = await fetchAll(env, 'unit');
  const flags: boolean[] = [];
  for (const id of seed.unitIds) {
    flags.push((await completeItem(env, heldFor(held, id, 'translate'))).finalizeEnqueued);
  }
  expect(flags).toEqual([false, true]);
  const rows = await finalizeRows(env, seed.jobId);
  expect(rows).toHaveLength(1);
  expect(rows[0].state).toBe('created');
  expect(rows[0].singleton_key).toBe(seed.jobId);
  expect(rows[0].data.jobId).toBe(seed.jobId);
  const fin = await fetchHeld(env, 'finalize');
  expect(fin.data.jobId).toBe(seed.jobId);
  expect(fin.itemId).toBe(rows[0].id);
});

test('a rolled back last completion leaves no finalize item and the item active', async () => {
  const seed = await prepare(1, true);
  const held = await fetchHeld(env, 'unit');
  let r: any;
  await expect(
    env.queue.fencedWrite(held, async (f: any) => {
      r = await env.queue.complete(f, held);
      throw new Rollback();
    }, { rows: 1 }),
  ).rejects.toBeInstanceOf(Rollback);
  expect(r.finalizeEnqueued).toBe(true);
  expect(await finalizeRows(env, seed.jobId)).toHaveLength(0);
  const units = await itemRows(env, 'unit', seed.jobId);
  expect(units.map((u: any) => u.state)).toEqual(['active']);
  expect(await unitState(env, seed.unitIds[0])).toBe('pending');
  expect((await completeItem(env, held)).finalizeEnqueued).toBe(true);
  expect(await finalizeRows(env, seed.jobId)).toHaveLength(1);
});

test('a unit whose next stage is still queued holds finalize back', async () => {
  const seed = await prepare(2, true);
  const [u0] = seed.unitIds;
  const held = await fetchAll(env, 'unit');
  const h0 = heldFor(held, u0, 'translate');
  const r0 = await env.queue.fencedWrite(h0, async (f: any) => {
    await env.queue.enqueue(f, { kind: 'unit', data: { jobId: seed.jobId, unitId: u0, stage: 'improve' } });
    return env.queue.complete(f, h0);
  }, { rows: 2 });
  expect(r0.finalizeEnqueued).toBe(false);
  const r1 = await completeItem(env, heldFor(held, seed.unitIds[1], 'translate'));
  expect(r1.finalizeEnqueued).toBe(false);
  expect(await finalizeRows(env, seed.jobId)).toHaveLength(0);
  const improve = await fetchHeld(env, 'unit');
  expect(improve.data.stage).toBe('improve');
  expect((await completeItem(env, improve)).finalizeEnqueued).toBe(true);
  expect(await finalizeRows(env, seed.jobId)).toHaveLength(1);
});

async function raceRound(units: number) {
  const seed = await prepare(units, true);
  const held = await fetchAll(env, 'unit');
  expect(held).toHaveLength(units);
  const results = await race(units, (i: number) => completeItem(env, held[i]));
  expect(results.every((r: any) => r.status === 'fulfilled')).toBe(true);
  const flags = results.map((r: any) => r.value.finalizeEnqueued);
  expect(flags.filter(Boolean)).toHaveLength(1);
  expect(await finalizeRows(env, seed.jobId)).toHaveLength(1);
  for (const id of seed.unitIds) expect(await unitState(env, id)).toBe('done');
  const open = (await itemRows(env, 'unit', seed.jobId)).filter((u: any) => u.state !== 'completed');
  expect(open).toHaveLength(0);
}

test('two workers completing the last two units enqueue exactly one finalize item, repeated', async () => {
  for (let round = 0; round < 15; round++) await raceRound(2);
}, 60_000);

test('twelve workers completing twelve units at once enqueue exactly one finalize item, repeated', async () => {
  for (let round = 0; round < 4; round++) await raceRound(12);
}, 60_000);

test('completions of units of different jobs do not hold each other back', async () => {
  const seeds = [await prepare(1, true), await prepare(1, true)];
  const held = await fetchAll(env, 'unit');
  const results = await race(2, (i: number) =>
    completeItem(env, heldFor(held, seeds[i].unitIds[0], 'translate')));
  expect(results.every((r: any) => r.status === 'fulfilled')).toBe(true);
  expect(results.map((r: any) => r.value.finalizeEnqueued)).toEqual([true, true]);
  for (const s of seeds) expect(await finalizeRows(env, s.jobId)).toHaveLength(1);
});

test('the document being marked after the last unit completed enqueues nothing by itself', async () => {
  const seed = await prepare(1, false);
  const held = await fetchAll(env, 'unit');
  expect((await completeItem(env, held[0])).finalizeEnqueued).toBe(false);
  expect(await finalizeRows(env, seed.jobId)).toHaveLength(0);
  await env.admin.query('UPDATE documents SET units_complete = true WHERE id = $1', [seed.documentId]);
  expect(await finalizeRows(env, seed.jobId)).toHaveLength(0);
});
