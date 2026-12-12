// Resilience on the real compose stack: containers are killed and restarted in the middle of a translation,
// hostile files go through the real API. Nothing may hang, be lost or be corrupted.
// One stack per run; every scenario uses its own documents (unique text, so the engine memo cannot hide a repeat).
import {
  type User,
  engineRequests, expectedOutput, kill, makeDoc, output, raw, registerUser, restart, slowEngine,
  sleep, sql, start, startStack, status, stopStack, submit, upAll, upload, waitTerminal, waitUnits,
} from './support/stack';

const UNITS = 24;
const ENGINE_DELAY_MS = 700; // 24 units take about 17 s: a kill after 5 settled units lands inside the document
const FINISH_DEADLINE_MS = 240000; // stated bound: a killed or restarted component and the job is done within 4 minutes

let alice: User;
let bob: User;
let n = 0;
const fresh = (label: string) => makeDoc(`${label}${(n += 1)}`, UNITS);

/** Requests of `q` texts sent to the engine since `from`, grouped: how often each unit was asked for. */
function counts(requests: string[], units: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const q of requests) if (units.includes(q)) m.set(q, (m.get(q) ?? 0) + 1);
  return m;
}

/**
 * The job ended `succeeded`, the output is byte-equal to an uninterrupted run, every unit reached the engine,
 * and at most `inFlight` units were sent again (the calls that were open when the kill happened).
 */
async function expectCleanFinish(
  user: User,
  id: string,
  doc: { source: string; units: string[] },
  requestsBeforeKill: number,
  settledAtKill: number,
  label: string,
): Promise<void> {
  const end = await waitTerminal(user, id, FINISH_DEADLINE_MS);
  expect(end.state).toBe('succeeded');
  expect(end.units).toEqual({ done: doc.units.length, dead: 0, total: doc.units.length });
  expect(await output(user, id)).toBe(expectedOutput(doc));
  const all = counts(engineRequests(), doc.units);
  const asked = [...all.values()].reduce((a, b) => a + b, 0);
  expect(all.size).toBe(doc.units.length); // no unit lost
  const repeats = asked - doc.units.length;
  const inFlight = requestsBeforeKill - settledAtKill;
  console.log(`${label}: settled before kill=${settledAtKill}, engine requests before kill=${requestsBeforeKill}, engine requests total=${asked}, repeated=${repeats}, allowed(in flight)=${inFlight}`);
  expect(repeats).toBeLessThanOrEqual(Math.max(inFlight, 0));
}

/** Waits for 5 settled units, then requires the job to be running with at least one unit still pending. */
async function expectMidRun(user: User, id: string): Promise<void> {
  await waitUnits(user, id, 5);
  const s = await status(user, id);
  expect(s).toBeDefined();
  expect(['succeeded', 'failed', 'cancelled', 'expired']).not.toContain(s!.state);
  expect(s!.units.done).toBeLessThan(s!.units.total);
}

beforeAll(async () => {
  await startStack();
  slowEngine(ENGINE_DELAY_MS);
  alice = await registerUser('alice');
  bob = await registerUser('bob');
  // Preflight: a refusal such as 507 storage_full would make every scenario below meaningless. Fail the suite loudly.
  const probe = await upload(alice, `preflight-${Date.now()}`, makeDoc('preflight', 2).source);
  if (probe.status !== 202) throw new Error(`preflight upload refused: ${probe.status} ${probe.body}; the scenarios cannot run`);
}, 1560000);

afterAll(() => stopStack(), 400000);

describe('uninterrupted baseline', () => {
  it('produces the output the other scenarios compare with, byte for byte', async () => {
    const doc = fresh('base');
    const t0 = Date.now();
    const id = await submit(alice, `base-${Date.now()}`, doc.source);
    const end = await waitTerminal(alice, id, FINISH_DEADLINE_MS);
    expect(end.state).toBe('succeeded');
    expect(await output(alice, id)).toBe(expectedOutput(doc));
    expect(counts(engineRequests(), doc.units).size).toBe(UNITS + 1);
    console.log(`baseline: ${UNITS + 1} units in ${Date.now() - t0} ms`);
  });
});

describe('kills and restarts in the middle of a translation', () => {
  /**
   * Starts a job, waits for 5 settled units, kills the worker, reads the settled count (it cannot move with the worker
   * down), optionally kills the rest of the stack, then brings everything back and checks the finish.
   */
  async function runWith(label: string, user: User, wholeStack: boolean): Promise<void> {
    const doc = fresh(label);
    const id = await submit(user, `${label}-${Date.now()}`, doc.source);
    await waitUnits(user, id, 5);
    kill('worker');
    // The worker is down: the job must be running with a unit settled and a unit still pending, or the kill proves nothing.
    const atKill = await status(user, id);
    expect(atKill).toBeDefined();
    expect(atKill!.state).not.toBe('succeeded');
    expect(atKill!.units.done).toBeGreaterThan(0);
    expect(atKill!.units.done).toBeLessThan(atKill!.units.total);
    const settled = atKill!.units.done;
    // Only this document's requests: counting every request of the run would inflate the allowance for repeats.
    const before = [...counts(engineRequests(), doc.units).values()].reduce((a, b) => a + b, 0);
    if (wholeStack) kill();
    if (wholeStack) upAll();
    else start('worker');
    await expectCleanFinish(user, id, doc, before, settled, label);
  }

  it('worker killed mid-run and started again', async () => {
    await runWith('killworker', alice, false);
  });

  it('whole stack killed mid-run and started again with the volumes kept', async () => {
    await runWith('killstack', alice, true);
  });

  it('PostgreSQL restarted mid-run', async () => {
    const doc = fresh('pg');
    const id = await submit(alice, `pg-${Date.now()}`, doc.source);
    await expectMidRun(alice, id);
    restart('postgres');
    const end = await waitTerminal(alice, id, FINISH_DEADLINE_MS);
    expect(end.state).toBe('succeeded');
    expect(await output(alice, id)).toBe(expectedOutput(doc));
    // Nothing was lost: every unit reached the engine; repeats are bounded by the calls open at the restart.
    const all = counts(engineRequests(), doc.units);
    const repeats = [...all.values()].reduce((a, b) => a + b, 0) - doc.units.length;
    console.log(`postgres restart: repeated engine requests=${repeats}`);
    expect(all.size).toBe(doc.units.length);
    expect(repeats).toBeLessThanOrEqual(2);
  });

  it('engine restarted mid-run', async () => {
    const doc = fresh('eng');
    const id = await submit(alice, `eng-${Date.now()}`, doc.source);
    await expectMidRun(alice, id);
    restart('engine-stand-in');
    slowEngine(ENGINE_DELAY_MS); // the scripted delay lives in the stand-in's memory
    const end = await waitTerminal(alice, id, FINISH_DEADLINE_MS);
    expect(end.state).toBe('succeeded');
    expect(await output(alice, id)).toBe(expectedOutput(doc));
    const all = counts(engineRequests(), doc.units);
    const repeats = [...all.values()].reduce((a, b) => a + b, 0) - doc.units.length;
    console.log(`engine restart: repeated engine requests=${repeats}`);
    expect(all.size).toBe(doc.units.length);
    expect(repeats).toBeLessThanOrEqual(2);
  });
});

describe('concurrent and repeated submissions', () => {
  it('two users submit at once: both finish, each with its own output, neither sees the other job', async () => {
    const a = fresh('alice');
    const b = fresh('bob');
    const [ida, idb] = await Promise.all([
      submit(alice, `two-a-${Date.now()}`, a.source),
      submit(bob, `two-b-${Date.now()}`, b.source),
    ]);
    expect(ida).not.toBe(idb);
    const [ea, eb] = await Promise.all([waitTerminal(alice, ida, FINISH_DEADLINE_MS), waitTerminal(bob, idb, FINISH_DEADLINE_MS)]);
    expect([ea.state, eb.state]).toEqual(['succeeded', 'succeeded']);
    expect(await output(alice, ida)).toBe(expectedOutput(a));
    expect(await output(bob, idb)).toBe(expectedOutput(b));
    expect((await raw(`/jobs/${ida}`, {}, bob)).status).toBe(404);
    expect((await raw(`/jobs/${idb}/output`, {}, alice)).status).toBe(404);
  });

  it('the same idempotency key sent three times at once makes one job and one translation', async () => {
    const doc = fresh('idem');
    const key = `idem-${Date.now()}`;
    const results = await Promise.all([1, 2, 3].map(() => upload(alice, key, doc.source)));
    const ok = results.filter((r) => r.status === 202);
    // A request that loses the race may be told to retry (409 key in use); none may create a second job.
    for (const r of results) expect([202, 409]).toContain(r.status);
    expect(ok.length).toBeGreaterThanOrEqual(1);
    const ids = new Set(ok.map((r) => r.json!.id as string));
    expect(ids.size).toBe(1);
    const id = [...ids][0]!;
    const again = await upload(alice, key, doc.source);
    expect(again.status).toBe(202);
    expect(again.json!.id).toBe(id);
    expect((await waitTerminal(alice, id, FINISH_DEADLINE_MS)).state).toBe('succeeded');
    expect(await output(alice, id)).toBe(expectedOutput(doc));
    const all = counts(engineRequests(), doc.units);
    expect([...all.values()].every((c) => c === 1)).toBe(true);
    expect(sql(`select count(*) from jobs where idempotency_key = '${key}'`)).toBe('1');
  });

  it('the same key with another file is refused as a conflict and creates nothing', async () => {
    const key = `conflict-${Date.now()}`;
    const first = fresh('c1');
    const id = await submit(alice, key, first.source);
    const second = await upload(alice, key, fresh('c2').source);
    expect(second.status).toBe(409);
    expect(second.json?.code).toBe('idempotency_conflict');
    expect(sql(`select count(*) from jobs where idempotency_key = '${key}'`)).toBe('1');
    await waitTerminal(alice, id, FINISH_DEADLINE_MS);
  });
});

describe('hostile files through the real API', () => {
  const cases: Array<{ name: string; status: number; code: string; send: () => Promise<Awaited<ReturnType<typeof upload>>> }> = [
    { name: 'empty file', status: 400, code: 'empty_file', send: () => upload(bob, `h-empty-${Date.now()}`, '', 'empty.md') },
    {
      name: 'text over the plan size (171000 bytes)',
      status: 422,
      code: 'text_size_limit',
      send: () => upload(bob, `h-plan-${Date.now()}`, `# Big\n\n${'word '.repeat(34200)}\n`, 'big.md'),
    },
    {
      name: 'over the server ceiling (28 MiB)',
      status: 413,
      code: 'upload_too_large',
      send: () => upload(bob, `h-huge-${Date.now()}`, Buffer.alloc(28 * 1024 * 1024, 0x61), 'huge.md'),
    },
    {
      name: 'binary content named .md',
      status: 422,
      code: 'binary_in_text',
      send: () => upload(bob, `h-bin-${Date.now()}`, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]), 'fake.md'),
    },
    {
      name: 'unsupported type',
      status: 415,
      code: 'unsupported_type',
      send: () => upload(bob, `h-type-${Date.now()}`, 'MZ not a document', 'program.exe', 'application/octet-stream'),
    },
    {
      name: 'broken encoding',
      status: 422,
      code: 'invalid_utf8',
      send: () => upload(bob, `h-enc-${Date.now()}`, Buffer.from([0x23, 0x20, 0x48, 0x69, 0x0a, 0xff, 0xfe, 0xc3, 0x28, 0x0a]), 'enc.md'),
    },
  ];

  for (const c of cases) {
    it(`${c.name}: ${c.status} ${c.code}`, async () => {
      const r = await c.send();
      expect({ status: r.status, code: r.json?.code }).toEqual({ status: c.status, code: c.code });
    });
  }

  it('creates no job for any refused file, and the stack still accepts a good file afterwards', async () => {
    const doc = fresh('after');
    const id = await submit(bob, `after-${Date.now()}`, doc.source);
    expect((await waitTerminal(bob, id, FINISH_DEADLINE_MS)).state).toBe('succeeded');
    expect(await output(bob, id)).toBe(expectedOutput(doc));
    // Bob's only job is the good one.
    expect(sql(`select count(*) from jobs j join accounts a on a.id = j.account_id where a.email like 'bob-%'`)).toBe('2');
  });
});

describe('after everything', () => {
  it('no job is left outside a terminal state and the liveness endpoints answer', async () => {
    await sleep(1000);
    expect(sql("select count(*) from jobs where state not in ('succeeded','failed','cancelled','expired')")).toBe('0');
    expect((await raw('/healthz/live')).status).toBe(200);
  });
});
