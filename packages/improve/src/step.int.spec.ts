import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createGateway, createOpenAiProvider, MODEL_PRICES } from '@document-translator/llm';
import { createFakeProvider } from '@document-translator/llm/testing';
import type { FakeStep } from '@document-translator/llm/testing';
import { handleUnit } from '@document-translator/translate';
import { connect } from '../../db/test/helpers/database';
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
  runTimeoutMs?: number;
  log?: (line: Record<string, unknown>) => void;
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
  const postEngine = createImproveStep({ gateway, db: env.app, maxTurns: rig.maxTurns ?? 4, runTimeoutMs: rig.runTimeoutMs ?? 20_000, ...(rig.log === undefined ? {} : { log: rig.log }) });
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
    ['a provider 500', { script: [{ kind: 'http', status: 500 }, { kind: 'http', status: 500 }] as FakeStep[] }, 'provider_unavailable status=500'],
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

  it('a provider 400 keeps its status, code, type and param in the record, the job event and the log line, and no message', async () => {
    const provider = createFakeProvider([{ kind: 'http', status: 400, code: 'model_not_found', type: 'invalid_request_error', param: 'model' }]);
    const lines: Array<Record<string, unknown>> = [];
    const jobId = await runWith({ provider, log: (line) => lines.push(line) });
    const note = 'provider_invalid_request status=400 code=model_not_found type=invalid_request_error param=model';
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'skipped', note });
    const events = (await env.admin.query("SELECT payload FROM job_events WHERE job_id=$1 AND kind='improvement'", [jobId])).rows;
    expect(events[0].payload).toMatchObject({ outcome: 'skipped', note });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      event: 'improve_provider_failure', job_id: jobId, failure: 'provider_invalid_request',
      provider_status: 400, provider_code: 'model_not_found', provider_type: 'invalid_request_error', provider_param: 'model',
    });
    expect(JSON.stringify([lines, await improvementOf(jobId), events])).not.toContain('fake http');
    expect((await jobOf(jobId)).state).toBe('succeeded');
  });

  it('a provider detail that is not a short identifier (a sentence) is dropped, never stored', async () => {
    const provider = createFakeProvider([{ kind: 'http', status: 400, code: 'bad request: the text said hello world', type: 'invalid_request_error' }]);
    const jobId = await runWith({ provider });
    expect(await improvementOf(jobId)).toMatchObject({ note: 'provider_invalid_request status=400 type=invalid_request_error' });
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

// What the first hostile review of the stage found, and the stale attempt that the author's tests did not reach.
const defaultStub = (request: any) => {
  const q = String((request.body as any).q);
  return { status: 200, json: { translatedText: PREFIX + (q.includes('REJECTME') ? q + ' 99' : q) } };
};
const countOf = async (table: string, jobId: string): Promise<number> =>
  (await env.admin.query(`SELECT count(*)::int AS n FROM ${table} WHERE job_id=$1`, [jobId])).rows[0].n;
/** Gives the item to a newer delivery: the attempt the caller holds is stale from here on. */
const takeOver = async (itemId: string): Promise<any> => {
  await env.admin.query("UPDATE pgboss.job SET state='retry', retry_count = retry_count + 1, start_after = now() WHERE id=$1", [itemId]);
  return env.queue.fetch('unit');
};
const noStop = (): AbortSignal => new AbortController().signal;

describe('a stale attempt', () => {
  it('that lost its item after the engine answered sends no request, writes nothing, and the new holder pays each turn once', async () => {
    const provider = createFakeProvider([call('c1', 'propose_edit', { text: GOOD_EDIT }), done]);
    const deps = depsFor({ provider });
    const jobId = await submitJob(env, FLAGGED + '\n');
    await drain(env, 'prepare', deps);
    const held = await env.queue.fetch('unit');
    let newer: any = null;
    const stale = { ...deps, afterEngineCall: async () => { newer = await takeOver(held.itemId); } };
    await expect(handleUnit(stale, held, noStop())).rejects.toBeDefined();
    expect(newer).not.toBeNull();
    expect(provider.requests).toHaveLength(0);
    expect(await improveLedger(jobId)).toEqual([]);
    expect([await countOf('improve_turns', jobId), await countOf('improvements', jobId)]).toEqual([0, 0]);
    expect((await unitOf(jobId)).result_text).toBeNull();
    expect((await jobOf(jobId)).improved_blocks).toBe(0);

    await handleUnit(deps, newer, noStop());
    expect(provider.requests).toHaveLength(2);
    expect((await improveLedger(jobId)).filter((row) => row.event === 'reserved')).toEqual([
      { turn_index: 0, event: 'reserved', status: null, n: 1 }, { turn_index: 1, event: 'reserved', status: null, n: 1 },
    ]);
    expect((await unitOf(jobId)).text_source).toBe('improved');
  });

  it('that lost its item while a request is in flight stores no turn and settles no call', async () => {
    const provider = createFakeProvider([
      { kind: 'delay', ms: 600, then: call('c1', 'propose_edit', { text: GOOD_EDIT }) },
      call('c2', 'propose_edit', { text: GOOD_EDIT }),
      done,
    ]);
    const deps = depsFor({ provider });
    const jobId = await submitJob(env, FLAGGED + '\n');
    await drain(env, 'prepare', deps);
    const held = await env.queue.fetch('unit');
    let newer: any = null;
    provider.onRequest = (n) => { if (n === 1) void takeOver(held.itemId).then((next) => { newer = next; }); };
    await expect(handleUnit(deps, held, noStop())).rejects.toBeDefined();
    expect(newer).not.toBeNull();
    provider.onRequest = undefined;
    // The request left, so the call stays reserved; nothing of its answer was kept.
    expect(await improveLedger(jobId)).toEqual([{ turn_index: 0, event: 'reserved', status: null, n: 1 }]);
    expect([await countOf('improve_turns', jobId), await countOf('improvements', jobId)]).toEqual([0, 0]);
    expect((await unitOf(jobId)).result_text).toBeNull();

    await handleUnit(deps, newer, noStop());
    expect((await unitOf(jobId)).text_source).toBe('improved');
    expect((await env.admin.query('SELECT turn_index FROM improve_turns WHERE job_id=$1 ORDER BY 1', [jobId])).rows.map((r) => r.turn_index)).toEqual([0, 1]);
  });
});

describe('a refused answer', () => {
  it('is stored with its settlement: a unit delivered again after the worker died before its result write sends nothing', async () => {
    const provider = createFakeProvider([{ kind: 'refusal', usage: { inputTokens: 12, outputTokens: 3 } }]);
    const base = depsFor({ provider });
    let dead = true;
    const queue = new Proxy(env.queue, {
      get: (target: any, key) => (key === 'fencedWrite'
        ? (held: any, fn: any, options: any) => (dead && options.rows === 8 ? Promise.reject(new Error('worker died')) : target.fencedWrite(held, fn, options))
        : typeof target[key] === 'function' ? target[key].bind(target) : target[key]),
    });
    const deps = { ...base, queue };
    const jobId = await submitJob(env, FLAGGED + '\n');
    await drain(env, 'prepare', deps);
    const held = await env.queue.fetch('unit');
    await expect(handleUnit(deps, held, noStop())).rejects.toThrow('worker died');
    expect(provider.requests).toHaveLength(1);
    expect((await unitOf(jobId)).result_text).toBeNull();

    dead = false;
    await env.admin.query("UPDATE pgboss.job SET state='retry', retry_count = retry_count + 1, start_after = now() WHERE id=$1", [held.itemId]);
    await drain(env, 'unit', deps);
    await drain(env, 'finalize', deps);
    expect(provider.requests).toHaveLength(1);
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'skipped', note: 'provider_refused' });
    expect((await jobOf(jobId)).state).toBe('succeeded');
    expect((await improveLedger(jobId)).filter((row) => row.event === 'reserved')).toEqual([{ turn_index: 0, event: 'reserved', status: null, n: 1 }]);
  });
});

describe('an optional stage that cannot do its work', () => {
  afterEach(() => env.stub.on('POST /translate', defaultStub));

  it('does not fail the unit when the engine candidate cannot be stored in the record (a NUL character)', async () => {
    env.stub.on('POST /translate', (request: any) => ({ status: 200, json: { translatedText: PREFIX + String((request.body as any).q) + ' 99\u0000' } }));
    const jobId = await runWith({ provider: null }, 'NULCASE the price is 42 dollars today.\n');
    expect((await jobOf(jobId)).state).toBe('succeeded');
    expect((await unitOf(jobId)).flag).toBe('kept_source');
    const record = await improvementOf(jobId);
    expect(record).toMatchObject({ outcome: 'skipped', note: 'provider_not_configured' });
    expect(record.engine_text).toContain('99');
    expect(record.engine_text).not.toContain('\u0000');
  });

  it('does not fail the unit when the record itself cannot be written: the fallback result and the job still commit', async () => {
    await env.admin.query('ALTER TABLE improvements RENAME TO improvements_away');
    let jobId: string;
    try {
      jobId = await runWith({ provider: null });
    } finally {
      await env.admin.query('ALTER TABLE improvements_away RENAME TO improvements');
    }
    expect((await jobOf(jobId)).state).toBe('succeeded');
    expect((await unitOf(jobId)).flag).toBe('kept_source');
    expect(await improvementOf(jobId)).toBeUndefined();
  });

  it('counts an accepted improvement exactly once even when its record cannot be written, and says in the events that the record is missing', async () => {
    const provider = createFakeProvider([call('c1', 'propose_edit', { text: GOOD_EDIT }), done]);
    await env.admin.query('ALTER TABLE improvements RENAME TO improvements_away');
    let jobId: string;
    try {
      jobId = await runWith({ provider });
    } finally {
      await env.admin.query('ALTER TABLE improvements_away RENAME TO improvements');
    }
    expect((await unitOf(jobId)).text_source).toBe('improved');
    expect((await jobOf(jobId)).improved_blocks).toBe(1);
    const events = (await env.admin.query("SELECT payload FROM job_events WHERE job_id=$1 AND kind='improvement'", [jobId])).rows;
    expect(events.map((e) => e.payload)).toEqual([expect.objectContaining({ outcome: 'improved', note: 'record_unavailable' })]);
  });

  it('gives a replay the same tool arguments as the paid run: a NUL inside them is gone before the call is settled, stored and executed', async () => {
    const provider = createFakeProvider([
      { kind: 'success', text: '', toolCalls: [{ id: 'c1', name: 'propose_edit', arguments: '{"text":"' + GOOD_EDIT + '\u0000"}' }] },
      done,
    ]);
    const jobId = await runWith({ provider });
    expect((await unitOf(jobId)).text_source).toBe('improved');
    const stored = (await env.admin.query('SELECT answer FROM improve_turns WHERE job_id=$1 AND turn_index=0', [jobId])).rows[0].answer;
    expect(JSON.parse(stored.toolCalls[0].arguments)).toEqual({ text: GOOD_EDIT });
  });

  it('stores a paid turn whose text has a lone surrogate, so that a delivery after a death does not pay for it again', async () => {
    const provider = createFakeProvider([
      { kind: 'success', text: 'bad\uD800', toolCalls: [{ id: 'c1', name: 'propose_edit', arguments: JSON.stringify({ text: GOOD_EDIT }) }] },
      done,
    ]);
    const jobId = await runWith({ provider });
    expect((await unitOf(jobId)).text_source).toBe('improved');
    expect((await env.admin.query('SELECT answer FROM improve_turns WHERE job_id=$1 AND turn_index=0', [jobId])).rows[0].answer.text).toBe('bad�');
  });

  it('stores a paid turn whose text carries a NUL character, so that a delivery after a death does not pay for it again', async () => {
    const provider = createFakeProvider([
      { kind: 'success', text: 'thin\u0000king', toolCalls: [{ id: 'c1', name: 'propose_edit', arguments: JSON.stringify({ text: GOOD_EDIT }) }] },
      done,
    ]);
    const jobId = await runWith({ provider });
    expect((await unitOf(jobId)).text_source).toBe('improved');
    const turns = (await env.admin.query('SELECT turn_index, answer FROM improve_turns WHERE job_id=$1 ORDER BY 1', [jobId])).rows;
    expect(turns.map((row) => row.turn_index)).toEqual([0, 1]);
    expect(turns[0].answer.text).toBe('thinking');
  });

  it('never lets an edit with a NUL character become the unit text', async () => {
    const provider = createFakeProvider([call('c1', 'propose_edit', { text: GOOD_EDIT + '\u0000' }), done]);
    const jobId = await runWith({ provider });
    expect((await jobOf(jobId)).state).toBe('succeeded');
    expect((await unitOf(jobId)).text_source).toBeNull();
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'kept_engine', note: 'no_accepted_edit' });
  });

  it('a blocked read of the stored turns does not hang the unit: the step gives up at its run limit', async () => {
    const provider = createFakeProvider([]);
    const deps = depsFor({ provider, runTimeoutMs: 1500 });
    const jobId = await submitJob(env, FLAGGED + '\n');
    await drain(env, 'prepare', deps);
    // Its own connection: a hung run must not leave the shared admin connection inside this transaction.
    const locker = await connect(env.db.migratorUrl);
    // The lock lets go by itself after 15 s, so a step that does wait for it fails this test instead of stalling the rest.
    const letGo = setTimeout(() => { void locker.query('ROLLBACK').catch(() => undefined); }, 15_000);
    try {
      await locker.query('BEGIN');
      await locker.query('LOCK TABLE improve_turns IN ACCESS EXCLUSIVE MODE');
      await drain(env, 'unit', deps);
    } finally {
      clearTimeout(letGo);
      await locker.query('ROLLBACK').catch(() => undefined);
      await locker.end().catch(() => undefined);
    }
    await drain(env, 'finalize', deps);
    expect(provider.requests).toHaveLength(0);
    expect((await jobOf(jobId)).state).toBe('succeeded');
    expect((await unitOf(jobId)).flag).toBe('kept_source');
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'skipped', note: 'turn_store_unavailable' });
  }, 40_000);
});

describe('the real provider client against a local server that answers like the provider', () => {
  // The provider's rule for gpt-6-luna on chat completions: function tools only at reasoning effort none, and the
  // effort is medium when the field is missing. The server refuses exactly as the provider did on the live run.
  const REFUSAL = "Function tools with reasoning_effort are not supported for gpt-6-luna in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.";
  type Answer = (body: any) => { status: number; json: unknown };
  const refuse = (message: string) => ({
    status: 400, json: { error: { message, type: 'invalid_request_error', param: 'reasoning_effort', code: null } },
  });
  const likeProvider: Answer = (body) => (Array.isArray(body.tools) && body.reasoning_effort !== 'none'
    ? refuse(REFUSAL)
    : { status: 200, json: {
      id: 'c', object: 'chat.completion', created: 0, model: body.model,
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: 'done', refusal: null } }],
      usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
    } });
  let answer: Answer = likeProvider;
  const seen: Array<{ method: string; path: string; body: any }> = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      seen.push({ method: req.method ?? '', path: req.url ?? '', body });
      const { status, json } = answer(body);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    });
  });
  let baseUrl = '';
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  beforeEach(() => { seen.length = 0; answer = likeProvider; });
  const provider = () => createOpenAiProvider({ apiKey: 'test', baseUrl }) as any;

  it('sends chat completions with function tools at reasoning effort none, so the model answers', async () => {
    const jobId = await runWith({ provider: provider() });
    expect(seen).toHaveLength(1);
    const { method, path, body } = seen[0]!;
    expect([method, path]).toEqual(['POST', '/v1/chat/completions']);
    expect(Object.keys(body).sort()).toEqual(['max_completion_tokens', 'messages', 'model', 'reasoning_effort', 'tools']);
    expect(body).toMatchObject({ model: 'gpt-6-luna', reasoning_effort: 'none', max_completion_tokens: 800 });
    expect(body.tools.map((t: any) => t.function.name).sort()).toEqual(['check_translation', 'get_neighbours', 'lookup_term', 'propose_edit']);
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'kept_engine', note: 'no_accepted_edit', turns: 1 });
  });

  it('keeps the first line of the provider message about a refused parameter in the note and the log line', async () => {
    answer = () => refuse(`${REFUSAL}\nA second line that is never kept.`);
    const lines: Array<Record<string, unknown>> = [];
    const jobId = await runWith({ provider: provider(), log: (line) => lines.push(line) });
    const kept = REFUSAL.slice(0, 200);
    const note = `provider_invalid_request status=400 type=invalid_request_error param=reasoning_effort message=${JSON.stringify(kept)}`;
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'skipped', note });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ provider_param: 'reasoning_effort', provider_message: kept, note });
    expect(JSON.stringify([lines, await improvementOf(jobId)])).not.toContain('second line');
  });

  it('keeps no provider message that repeats document text', async () => {
    answer = () => refuse(`Invalid value near: ${FLAGGED}`);
    const lines: Array<Record<string, unknown>> = [];
    const jobId = await runWith({ provider: provider(), log: (line) => lines.push(line) });
    expect(await improvementOf(jobId)).toMatchObject({
      outcome: 'skipped', note: 'provider_invalid_request status=400 type=invalid_request_error param=reasoning_effort',
    });
    expect(lines[0]).toMatchObject({ provider_message: null });
  });

  // Hostile review: "Document text never reaches logs or stored notes", through the real step, the real record and the log line.
  it.each([
    ['a fragment shorter than 16 characters', `Invalid value near '${FLAGGED.slice(9, 24)}'`, FLAGGED.slice(9, 24)],
    ['the sentence with its case changed', `Invalid value: ${FLAGGED.toUpperCase()}`, FLAGGED.toUpperCase()],
  ])('keeps no provider message that carries document text: %s', async (_name, message, leaked) => {
    expect(FLAGGED.toLowerCase()).toContain(leaked.toLowerCase());
    answer = () => refuse(message);
    const lines: Array<Record<string, unknown>> = [];
    const jobId = await runWith({ provider: provider(), log: (line) => lines.push(line) });
    expect(lines).toHaveLength(1);
    // The record's engine_text holds the machine translation by design; the note and the log line must not carry document text.
    const { note } = await improvementOf(jobId);
    expect(note).toMatch(/^provider_invalid_request status=400/);
    expect(JSON.stringify([lines, note])).not.toContain(leaked);
  });
});

describe('an accepted edit', () => {
  afterEach(() => env.stub.on('POST /translate', defaultStub));
  const NAMED = 'REJECTME Alice owes Bob 42 dollars today.';

  it('cannot change a name the engine kept: the check that lets it through checks no names, so the step does', async () => {
    const provider = createFakeProvider([call('c1', 'propose_edit', { text: PREFIX + 'REJECTME Carol owes Bob 42 dollars today.' }), done]);
    const jobId = await runWith({ provider }, NAMED + '\n');
    expect((await unitOf(jobId)).text_source).toBeNull();
    expect((await unitOf(jobId)).flag).toBe('kept_source');
    expect(await improvementOf(jobId)).toMatchObject({ outcome: 'kept_engine', note: 'no_accepted_edit' });
  });

  it('keeps the names, and may change the words around them', async () => {
    const provider = createFakeProvider([call('c1', 'propose_edit', { text: GOOD_EDIT.replace('the price is', 'Alice owes') }), done]);
    const jobId = await runWith({ provider }, 'REJECTME Alice owes 42 dollars today.\n');
    expect((await unitOf(jobId)).text_source).toBe('improved');
  });

  it('when the engine handed the source back, a sentence-initial word is not a name, a name inside the sentence still is', async () => {
    env.stub.on('POST /translate', (request: any) => ({ status: 200, json: { translatedText: String((request.body as any).q) } }));
    const sentence = 'Please tell Alice that Bob pays 42 dollars today.';
    const wrong = createFakeProvider([call('c1', 'propose_edit', { text: PREFIX + 'Carol, Bob pays 42 dollars today.' }), done]);
    const kept = await runWith({ provider: wrong }, sentence + '\n');
    expect((await unitOf(kept)).text_source).toBeNull();
    const right = createFakeProvider([call('c1', 'propose_edit', { text: PREFIX + 'Alice, Bob pays 42 dollars today.' }), done]);
    const improved = await runWith({ provider: right }, sentence + '\n');
    expect((await unitOf(improved)).text_source).toBe('improved');
  });
});
