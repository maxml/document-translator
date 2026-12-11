import { Proc } from './procs.mjs';
import { FULL } from './parts.mjs';
import { sleep } from './db.mjs';

export function record(list, scenario, name, ok, detail) {
  list.push({ scenario, name, ok, detail });
  const tail = detail === undefined ? '' : ` ${JSON.stringify(detail)}`;
  console.log(`${ok ? '  PASS  ' : '  RED   '}${scenario}: ${name}${tail}`);
}

async function openItem(ctx, rowId, tag) {
  const queue = `sw-${rowId}-${tag}`.toLowerCase().replace(/[^a-z0-9-]/g, '-');
  const subject = `unit-${rowId}-${tag}`;
  await ctx.supervisor.createQueue(queue, { retryLimit: 3, retryDelay: 0, expireInSeconds: 8 });
  const id = await ctx.supervisor.send(queue, { subject });
  return { queue, subject, id };
}

function worker(role, item, extraEnv) {
  const file = new URL('./worker.mjs', import.meta.url).pathname;
  return new Proc(file, [], { ROLE: role, QUEUE: item.queue, SUBJECT: item.subject, ...extraEnv });
}

function launch(procs, role, item, extraEnv) {
  const proc = worker(role, item, extraEnv);
  procs.push(proc);
  return proc;
}

async function snapshot(ctx, item) {
  const job = await ctx.admin.query(
    'select state, retry_count, output from pgboss.job where name = $1 and id = $2::uuid',
    [item.queue, item.id]);
  const rows = await ctx.admin.query(
    'select attempt, event, detail from ledger where job_id = $1::uuid order by id',
    [item.id]);
  const row = job.rows[0] ?? {};
  return {
    state: row.state ?? null,
    retry: Number(row.retry_count),
    by: row.output?.by ?? null,
    settled: rows.rows.filter((r) => r.event === 'settled').map((r) => Number(r.attempt)),
    events: rows.rows.map((r) => `${r.event}@${r.attempt}`),
  };
}

const fetchedBy = (proc) => proc.events.find((e) => e.ev === 'fetched');
const refusal = (proc) => proc.events.find((e) => e.ev === 'refused');
const countEvents = (procs, ev) =>
  procs.reduce((n, p) => n + p.events.filter((e) => e.ev === ev).length, 0);
const isResult = (e) => e.ev === 'result';
const isPaused = (e) => e.ev === 'paused';

function namesBothAttempts(event, held, current) {
  return event?.code === 'stale_attempt' && typeof event.message === 'string'
    && event.message.includes(`held attempt ${held}`)
    && event.message.includes(`attempt ${current}`);
}

async function stopAll(procs) {
  for (const proc of procs) {
    try {
      if (proc.state() === 'T') proc.signal('SIGCONT');
    } catch { /* cleanup must not throw */ }
    try { await proc.stop(); } catch { /* cleanup must not throw */ }
  }
}

async function guarded(list, scenario, body) {
  const procs = [];
  try {
    await body(procs);
  } catch (error) {
    record(list, scenario, 'scenario ran to the end', false, error.message);
  } finally {
    await stopAll(procs);
  }
}

async function freeze(proc) {
  await proc.waitFor(isPaused, 60000);
  proc.signal('SIGSTOP');
  for (let i = 0; i < 40; i += 1) {
    if (proc.state() === 'T') return;
    await sleep(50);
  }
  throw new Error('worker did not reach the stopped state');
}

async function resume(proc) {
  proc.signal('SIGCONT');
  proc.send('go');
  return proc.waitFor(isResult, 60000);
}

async function scenarioOne(ctx, rowId, parts, list) {
  const sc = 'S1 other worker already completed';
  await guarded(list, sc, async (procs) => {
    const item = await openItem(ctx, rowId, 's1');
    const A = launch(procs, 'A', item, { PARTS: JSON.stringify(parts), PAUSE: 'after-external' });
    await freeze(A);
    const B = launch(procs, 'B', item, { PARTS: JSON.stringify(FULL), PAUSE: 'none', FETCH_WINDOW_S: '40' });
    await B.waitFor(isResult, 60000);
    const before = await snapshot(ctx, item);
    await resume(A);
    const after = await snapshot(ctx, item);
    const a = fetchedBy(A)?.attempt;
    const b = fetchedBy(B)?.attempt;
    record(list, sc, 'B fetched the item at the next attempt', b === a + 1, { a, b });
    record(list, sc, 'B completed the item', before.state === 'completed' && before.by === 'B',
      { state: before.state, by: before.by });
    record(list, sc, 'the stale worker wrote no second settled row', after.settled.length === 1, after.events);
    record(list, sc, 'the item is still completed by B', after.by === 'B', { by: after.by });
    const refused = refusal(A);
    record(list, sc, 'the refusal is stale_attempt and names both attempts',
      namesBothAttempts(refused, a, b), refused ?? null);
  });
}

async function scenarioTwo(ctx, rowId, parts, list) {
  const sc = 'S2 other worker fetched and is still running';
  await guarded(list, sc, async (procs) => {
    const item = await openItem(ctx, rowId, 's2');
    const A = launch(procs, 'A', item, { PARTS: JSON.stringify(parts), PAUSE: 'after-external' });
    await freeze(A);
    const B = launch(procs, 'B', item, {
      PARTS: JSON.stringify(FULL), PAUSE: 'after-external', FETCH_WINDOW_S: '40',
    });
    await B.waitFor(isPaused, 60000);
    const before = await snapshot(ctx, item);
    await resume(A);
    const mid = await snapshot(ctx, item);
    B.send('go');
    await B.waitFor(isResult, 60000);
    const end = await snapshot(ctx, item);
    const a = fetchedBy(A)?.attempt;
    const b = fetchedBy(B)?.attempt;
    record(list, sc, 'B holds the item active at the next attempt',
      before.state === 'active' && before.retry === b, { state: before.state, retry: before.retry, b });
    record(list, sc, 'the stale worker wrote no settled row', mid.settled.includes(a) === false, mid.events);
    record(list, sc, "the item is still active at B's attempt after A resumed",
      mid.state === 'active' && mid.retry === b, { state: mid.state, retry: mid.retry, b });
    const refused = refusal(A);
    record(list, sc, 'the refusal is stale_attempt and names both attempts',
      namesBothAttempts(refused, a, b), refused ?? null);
    record(list, sc, 'B finished: one settled row and the item completed by B',
      end.state === 'completed' && end.by === 'B' && end.settled.length === 1,
      { state: end.state, by: end.by, events: end.events });
  });
}

async function scenarioInterleaved(ctx, rowId, parts, list) {
  const sc = 'I interleaved: the stale worker is stopped inside its write transaction';
  await guarded(list, sc, async (procs) => {
    const item = await openItem(ctx, rowId, 'i1');
    const A = launch(procs, 'A', item, { PARTS: JSON.stringify(parts), PAUSE: 'in-settled-tx' });
    await freeze(A);
    const B = launch(procs, 'B', item, {
      PARTS: JSON.stringify(FULL), PAUSE: 'before-complete', FETCH_WINDOW_S: '14',
    });
    const first = await B.waitFor((e) => ['paused', 'no_job', 'result'].includes(e.ev), 60000);
    await resume(A);
    const mid2 = await snapshot(ctx, item);
    if (first.ev === 'paused') {
      B.send('go');
      await B.waitFor(isResult, 60000);
    }
    const end = await snapshot(ctx, item);
    const both = [A, B];
    record(list, sc, 'one delivery', countEvents(both, 'fetched') === 1, countEvents(both, 'fetched'));
    record(list, sc, 'one external call', countEvents(both, 'external_call') === 1,
      countEvents(both, 'external_call'));
    const bad = mid2.state === 'active' && mid2.settled.some((x) => x !== mid2.retry);
    record(list, sc, 'no stale settled row committed while the item is active at another attempt',
      !bad, mid2.events);
    // The item may legitimately be back in 'retry' (it outlived its expiry), so the end state is a fact, not a verdict.
    record(list, sc, 'at most one settled row at the end', end.settled.length <= 1, { state: end.state, events: end.events });
  });
}

async function preludeRun(ctx, list, tag, mode) {
  const sc = tag === 'att' ? 'prelude attempt form' : 'prelude bare id';
  await guarded(list, sc, async (procs) => {
    const item = await openItem(ctx, 'pre', tag);
    const A = launch(procs, 'A', item, { MODE: mode, PAUSE: 'after-fetch' });
    await freeze(A);
    const B = launch(procs, 'B', item, {
      PARTS: JSON.stringify(FULL), PAUSE: 'after-external', FETCH_WINDOW_S: '40',
    });
    await B.waitFor(isPaused, 60000);
    const res = await resume(A);
    const snap = await snapshot(ctx, item);
    const b = fetchedBy(B)?.attempt;
    if (mode === 'complete-attempt') {
      record(list, sc, 'attempt form of complete affected 0 rows', res.affected === 0, { affected: res.affected });
      record(list, sc, "the item stays active at B's attempt",
        snap.state === 'active' && snap.retry === b, { state: snap.state, retry: snap.retry, b });
    } else {
      record(list, sc, 'bare id form of complete affected 1 row', res.affected === 1, { affected: res.affected });
      record(list, sc, 'the stale worker completed the item B is running',
        snap.state === 'completed', { state: snap.state });
    }
    try {
      B.send('go');
      await B.waitFor(isResult, 60000);
    } catch { /* the bare form may have taken the item; ignore */ }
  });
}

export async function runPrelude(ctx) {
  const assertions = [];
  await preludeRun(ctx, assertions, 'att', 'complete-attempt');
  await preludeRun(ctx, assertions, 'id', 'complete-id');
  return { assertions };
}

export async function runRow(rowId, parts, ctx) {
  const assertions = [];
  await scenarioOne(ctx, rowId, parts, assertions);
  await scenarioTwo(ctx, rowId, parts, assertions);
  await scenarioInterleaved(ctx, rowId, parts, assertions);
  return { assertions };
}
