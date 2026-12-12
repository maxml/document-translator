import { createGateway, MODEL_PRICES } from '@document-translator/llm';
import { createFakeProvider } from '@document-translator/llm/testing';
import type { FakeStep } from '@document-translator/llm/testing';
import { handleUnit } from '@document-translator/translate';
import {
  setupTranslateEnv, teardownTranslateEnv, PREFIX, submitJob, drain, outputOf,
} from '../../translate/test/env';
import type { TranslateEnv } from '../../translate/test/env';
import { createImproveStep } from './step';

// The stub engine adds a number the source does not have to any text with REJECTME, so the unit check rejects it and
// the unit is flagged. The real check, the real queue, the real ledger and the real gateway run; only the provider is a script.
const FLAGGED = 'REJECTME the price is 42 dollars today.';
const GOOD_EDIT = PREFIX + FLAGGED;

let env: TranslateEnv;
beforeAll(async () => {
  env = await setupTranslateEnv();
});
afterAll(async () => {
  await teardownTranslateEnv(env);
});

interface Rig {
  provider: ReturnType<typeof createFakeProvider> | null;
  capMicros?: number;
  timeoutMs?: number;
  maxTurns?: number;
}

function depsFor(rig: Rig) {
  const gateway = createGateway({
    provider: rig.provider as any,
    fencedWrite: (held: any, fn: any, options: any) => env.queue.fencedWrite(held, fn, options),
    model: 'gpt-6-luna',
    prices: MODEL_PRICES as any,
    capMicros: rig.capMicros ?? 1_000_000,
    timeoutMs: rig.timeoutMs ?? 2000,
    retries: 1,
    backoffMs: 0,
  });
  const postEngine = createImproveStep({ gateway, db: env.app, maxTurns: rig.maxTurns ?? 4, runTimeoutMs: 20_000 });
  return { ...env.deps, postEngine };
}

const call = (id: string, name: string, args: unknown): FakeStep =>
  ({ kind: 'success', text: '', toolCalls: [{ id, name, arguments: JSON.stringify(args) }] });
const done: FakeStep = { kind: 'success', text: 'done' };
const improvementOf = async (jobId: string): Promise<any> =>
  (await env.admin.query('SELECT * FROM improvements WHERE job_id=$1', [jobId])).rows[0];
const unitOf = async (jobId: string): Promise<any> =>
  (await env.admin.query('SELECT u.* FROM units u JOIN documents d ON d.id=u.document_id WHERE d.job_id=$1 ORDER BY position', [jobId])).rows[0];
const jobOf = async (jobId: string): Promise<any> => (await env.admin.query('SELECT * FROM jobs WHERE id=$1', [jobId])).rows[0];
const improveLedger = async (jobId: string): Promise<any[]> =>
  (await env.admin.query(
    "SELECT turn_index, event, status, count(*)::int AS n FROM ledger_events WHERE job_id=$1 AND stage='improve' GROUP BY 1,2,3 ORDER BY 1,2,3", [jobId])).rows;

async function runWith(rig: Rig, markdown = FLAGGED + '\n'): Promise<string> {
  const jobId = await submitJob(env, markdown);
  const deps = depsFor(rig);
  await drain(env, 'prepare', deps);
  await drain(env, 'unit', deps);
  await drain(env, 'finalize', deps);
  return jobId;
}

describe('the improvement agent after the engine', () => {
  it('repairs a flagged unit through tools, keeps the edit the check accepts, and every turn is in the ledger', async () => {
    const provider = createFakeProvider([
      call('c1', 'get_neighbours', { count: 1 }),
      call('c2', 'propose_edit', { text: GOOD_EDIT }),
      done,
    ]);
    const jobId = await runWith({ provider });
    const unit = await unitOf(jobId);
    expect(unit.result_text).toContain(GOOD_EDIT);
    expect(unit.text_source).toBe('improved');
    expect(unit.flag).toBeNull();
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'improved', improved_text: expect.stringContaining(GOOD_EDIT), turns: 3 });
    expect((await jobOf(jobId)).improved_blocks).toBe(1);
    expect((await jobOf(jobId)).state).toBe('succeeded');
    expect((await jobOf(jobId)).low_confidence).toBe(false);
    expect(await outputOf(env, jobId)).toContain(GOOD_EDIT);
    // The model was offered the closed list of tools, and each turn is one reserved and one settled ledger row.
    const offered = (provider.requests[0]!.request.tools as any[]).map((t) => t.name).sort();
    expect(offered).toEqual(['check_translation', 'get_neighbours', 'lookup_term', 'propose_edit']);
    expect(provider.requests).toHaveLength(3);
    expect(await improveLedger(jobId)).toEqual([
      { turn_index: 0, event: 'reserved', status: null, n: 1 }, { turn_index: 0, event: 'settled', status: 'success', n: 1 },
      { turn_index: 1, event: 'reserved', status: null, n: 1 }, { turn_index: 1, event: 'settled', status: 'success', n: 1 },
      { turn_index: 2, event: 'reserved', status: null, n: 1 }, { turn_index: 2, event: 'settled', status: 'success', n: 1 },
    ]);
    const events = (await env.admin.query("SELECT payload FROM job_events WHERE job_id=$1 AND kind='improvement'", [jobId])).rows;
    expect(events.map((e) => e.payload)).toEqual([expect.objectContaining({ stage: 'improve', outcome: 'improved' })]);
  });

  it('sends a unit that passed every check to no model at all', async () => {
    const provider = createFakeProvider([]);
    const jobId = await runWith({ provider }, 'Hello there, this text is fine.\n');
    expect((await unitOf(jobId)).text_source).toBe('engine');
    expect(provider.requests).toHaveLength(0);
    expect(await improvementOf(jobId)).toBeUndefined();
    expect(await improveLedger(jobId)).toEqual([]);
  });

  it('keeps the machine translation, and says why, when the edit does not pass the check', async () => {
    const provider = createFakeProvider([call('c1', 'propose_edit', { text: PREFIX + 'REJECTME the price is 43 dollars today.' }), done]);
    const jobId = await runWith({ provider });
    expect((await unitOf(jobId)).flag).toBe('kept_source');
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'kept_engine', note: 'no_accepted_edit', improved_text: null });
    expect((await jobOf(jobId)).improved_blocks).toBe(0);
  });

  it('stops at the turn bound: an agent that keeps calling tools makes at most maxTurns requests', async () => {
    const forever = Array.from({ length: 12 }, (_, i) => call(`c${i}`, 'check_translation', { text: GOOD_EDIT + ' x' }));
    const provider = createFakeProvider(forever);
    const jobId = await runWith({ provider, maxTurns: 3 });
    expect(provider.requests.length).toBeLessThanOrEqual(3);
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'skipped', note: 'max_turns' });
    expect((await jobOf(jobId)).state).toBe('succeeded');
  });

  describe.each([
    ['a provider 500', { script: [{ kind: 'http', status: 500 }, { kind: 'http', status: 500 }] as FakeStep[] }, 'provider_unavailable'],
    ['a refusal', { script: [{ kind: 'refusal' }] as FakeStep[] }, 'provider_refused'],
    ['a timeout', { script: [{ kind: 'hang' }, { kind: 'hang' }] as FakeStep[], timeoutMs: 200 }, 'provider_timeout'],
    ['an exhausted cap', { script: [] as FakeStep[], capMicros: 0 }, 'budget_exceeded'],
  ])('%s', (_name, rig: any, note) => {
    it('leaves the machine translation in place with a mark on the job, and the document still finishes', async () => {
      const provider = createFakeProvider(rig.script);
      const jobId = await runWith({ provider, ...(rig.capMicros === undefined ? {} : { capMicros: rig.capMicros }), ...(rig.timeoutMs === undefined ? {} : { timeoutMs: rig.timeoutMs }) });
      expect((await jobOf(jobId)).state).toBe('succeeded');
      expect((await unitOf(jobId)).flag).toBe('kept_source');
      expect((await unitOf(jobId)).text_source).toBeNull();
      expect(await improvementOf(jobId)).toMatchObject({ outcome: 'skipped', note });
      const events = (await env.admin.query("SELECT payload FROM job_events WHERE job_id=$1 AND kind='improvement'", [jobId])).rows;
      expect(events[0].payload).toMatchObject({ outcome: 'skipped', note });
      if (note === 'budget_exceeded') expect(provider.requests).toHaveLength(0);
    });
  });

  it('with no provider key the flagged unit is marked skipped and no model call or ledger row exists', async () => {
    const jobId = await runWith({ provider: null });
    expect((await jobOf(jobId)).state).toBe('succeeded');
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'skipped', note: 'provider_not_configured' });
    expect(await improveLedger(jobId)).toEqual([]);
  });

  it('a redelivered unit replays the turns it already paid for and asks the provider only for the rest', async () => {
    const provider = createFakeProvider([
      call('c1', 'get_neighbours', { count: 1 }),
      { kind: 'hang' },
      call('c2', 'propose_edit', { text: GOOD_EDIT }),
      done,
    ]);
    const deps = depsFor({ provider, timeoutMs: 5000 });
    const jobId = await submitJob(env, FLAGGED + '\n');
    await drain(env, 'prepare', deps);
    const held = await env.queue.fetch('unit');
    // The worker dies while the second turn is in flight: the handler's own signal is stopped.
    const stop = new AbortController();
    provider.onRequest = (n) => { if (n === 2) stop.abort(); };
    await expect(handleUnit(deps, held, stop.signal)).rejects.toBeDefined();
    expect((await unitOf(jobId)).result_text).toBeNull();
    const stored = (await env.admin.query('SELECT turn_index FROM improve_turns WHERE job_id=$1', [jobId])).rows;
    expect(stored.map((r) => r.turn_index)).toEqual([0]);

    await env.admin.query("UPDATE pgboss.job SET state='retry', retry_count = retry_count + 1, start_after = now() WHERE id=$1", [held.itemId]);
    provider.onRequest = undefined;
    await drain(env, 'unit', deps);
    await drain(env, 'finalize', deps);

    // Request 1 is turn 0, request 2 the interrupted turn 1, request 3 the new turn 1, request 4 turn 2: turn 0 was never sent again.
    expect(provider.requests).toHaveLength(4);
    const reservedTurn0 = (await improveLedger(jobId)).filter((r) => r.turn_index === 0 && r.event === 'reserved');
    expect(reservedTurn0).toEqual([{ turn_index: 0, event: 'reserved', status: null, n: 1 }]);
    expect((await unitOf(jobId)).text_source).toBe('improved');
    expect((await jobOf(jobId)).state).toBe('succeeded');
    expect((await jobOf(jobId)).improved_blocks).toBe(1);
  });

  it('a unit delivered again after it finished is billed once: no request, no new ledger row, one record', async () => {
    const provider = createFakeProvider([
      call('c1', 'propose_edit', { text: GOOD_EDIT }),
      done,
    ]);
    const deps = depsFor({ provider });
    const jobId = await submitJob(env, FLAGGED + '\n');
    await drain(env, 'prepare', deps);
    const held = await env.queue.fetch('unit');
    await handleUnit(deps, held, new AbortController().signal);
    const ledgerBefore = await improveLedger(jobId);
    expect(provider.requests).toHaveLength(2);
    // The queue delivers the same item again (the worker died after the write, before it acknowledged).
    await env.admin.query("UPDATE pgboss.job SET state='retry', retry_count = retry_count + 1, start_after = now() WHERE id=$1", [held.itemId]);
    await drain(env, 'unit', deps);
    await drain(env, 'finalize', deps);
    expect(provider.requests).toHaveLength(2);
    expect(await improveLedger(jobId)).toEqual(ledgerBefore);
    expect((await env.admin.query('SELECT 1 FROM improvements WHERE job_id=$1', [jobId])).rowCount).toBe(1);
    expect((await jobOf(jobId)).improved_blocks).toBe(1);
  });

  it('an unflagged job runs as before with the step registered', async () => {
    const deps = depsFor({ provider: createFakeProvider([]) });
    const jobId = await submitJob(env, 'Plain sentence number one here.\n');
    await drain(env, 'prepare', deps);
    await drain(env, 'unit', deps);
    await drain(env, 'finalize', deps);
    expect((await jobOf(jobId)).state).toBe('succeeded');
  });
});
