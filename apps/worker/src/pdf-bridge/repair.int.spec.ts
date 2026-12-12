import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { startThresholds } from '@document-translator/accepted-translation';
import { createEngineAdapter } from '@document-translator/engine';
import { createImproveStep } from '@document-translator/improve';
import { createIntake } from '@document-translator/intake';
import { defineStage } from '@document-translator/ledger';
import { createGateway, MODEL_PRICES } from '@document-translator/llm';
import { createFakeProvider } from '@document-translator/llm/testing';
import type { FakeStep } from '@document-translator/llm/testing';
import { createMemo } from '@document-translator/memo';
import { createPlans } from '@document-translator/plans';
import { registerTranslateStages } from '@document-translator/translate';
import type { TranslateDeps } from '@document-translator/translate';
import { createFileStore } from '@document-translator/storage';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine } from '../../../../packages/engine/src/testing/stub-engine';
import { ensureAccount } from '../../../../packages/db/test/helpers/rows';
import { setupQueueEnv, teardownQueueEnv } from '../../../../packages/queue/test/queue-helpers';
import type { QueueEnv } from '../../../../packages/queue/test/queue-helpers';
import { makeRoot, removeRoots, roomyOptions } from '../../../../packages/storage/testing';
import { newRun, runRegistry } from '../pdf/registry';
import type { RegisteredRun } from '../pdf/registry';
import { bridgeTranslate, subjectOf } from './bridge';
import { repairLimits } from './repair';

const PREFIX = String.fromCodePoint(0x43f, 0x435, 0x440, 0x435, 0x43a, 0x43b, 0x430, 0x434) + ': ';
// A string with a placeholder: the engine stand-in loses the placeholder of such a string, so its answer is refused.
const REFUSED = 'The first paragraph is here. The second one has {v1} in it.';
const call = (id: string, name: string, args: unknown): FakeStep => ({ kind: 'success', text: '', toolCalls: [{ id, name, arguments: JSON.stringify(args) }] });
const done: FakeStep = { kind: 'success', text: 'done' };

let env: QueueEnv;
let stub: Awaited<ReturnType<typeof startStubEngine>>;
let plans: ReturnType<typeof createPlans>;
let intake: ReturnType<typeof createIntake>;
let engineCalls = 0;
let provider: ReturnType<typeof createFakeProvider> | null = null;
let capMicros = 1_000_000;
let engineMode: 'normal' | 'outage' = 'normal';
let deps: TranslateDeps;
const saved = { ...repairLimits };

function buildDeps(): TranslateDeps {
  const gateway = createGateway({
    provider: provider as any,
    fencedWrite: (held: any, fn: any, options: any) => env.queue.fencedWrite(held, fn, options),
    model: 'gpt-6-luna', prices: MODEL_PRICES as any, capMicros, timeoutMs: 2000, retries: 0, backoffMs: 0,
  });
  return { ...deps, postEngine: createImproveStep({ gateway, db: env.app, maxTurns: 4, runTimeoutMs: 20_000 }) };
}

beforeAll(async () => {
  env = await setupQueueEnv({ kinds: ['pdf-run', 'prepare', 'unit', 'finalize'] });
  stub = await startStubEngine();
  stub.on('POST /translate', (request: any) => {
    engineCalls++;
    const q = String((request.body as any).q);
    // A text of several sentences comes back unchanged (refused as untranslated); a sentence is translated, or fails in an outage.
    if (q.length > 40 && q.includes('. ')) return { status: 200, json: { translatedText: q } };
    if (engineMode === 'outage' && q.startsWith('Second')) return { status: 500, json: { error: 'engine down' } };
    return { status: 200, json: { translatedText: PREFIX + (q.includes('{v') ? q.replace(/\{v\d+\}/g, '') : q) } };
  });
  plans = createPlans({ databaseUrl: env.db.appUrl });
  startThresholds({ LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2' });
  const uploadStore = await createFileStore(roomyOptions(await makeRoot()));
  const resultStore = await createFileStore(roomyOptions(await makeRoot()));
  deps = registerTranslateStages({
    db: env.app, queue: env.queue, memo: createMemo({ db: env.app, leaseMs: 30_000, pollIntervalMs: 100 }),
    engine: createEngineAdapter({ baseUrl: stub.url, imageDigest: DEFAULT_DIGEST, modelsChecksum: DEFAULT_MODELS_CHECKSUM, timeoutMs: 5000, retries: 0 }),
    store: uploadStore, resultStore, deadlines: env.deadlines,
    identity: { engineId: 'libretranslate', imageDigest: DEFAULT_DIGEST, modelVersion: 'libretranslate test' },
    capMicros: 1_000_000, lowConfidenceShare: 0.2,
  });
  defineStage({ name: 'improve', onUnknownOutcome: 'outcome-unknown' });
  intake = createIntake({
    db: env.app, queue: env.queue, store: uploadStore, resultStore, plans, deadlines: env.deadlines,
    languages: async () => [{ code: 'en', name: 'English', targets: ['uk'] }],
  });
});
afterAll(async () => {
  await plans?.close();
  await stub?.close();
  await teardownQueueEnv(env);
  await removeRoots();
});
afterEach(() => { Object.assign(repairLimits, saved); capMicros = 1_000_000; engineMode = 'normal'; });

const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');

/** A job with its pdf-run item taken, and a registered run for it: the state the handler hands to the bridge. */
async function startRun(): Promise<{ jobId: string; entry: RegisteredRun; token: string }> {
  const account = { accountId: randomUUID() };
  await ensureAccount(env.admin, account.accountId);
  const { jobId } = await intake.intakeFile(account, {
    stream: Readable.from([pdfBytes]), declaredName: 'doc.pdf', declaredType: 'application/pdf',
    sourceLanguage: 'en', targetLanguage: 'uk', idempotencyKey: randomUUID(),
  });
  const held = await env.queue.fetch('pdf-run');
  return redeliver(jobId, held);
}
function redeliver(jobId: string, held: any): { jobId: string; entry: RegisteredRun; token: string } {
  const entry = newRun({ held, jobId, source: 'en', target: 'uk' });
  const token = `repair-${randomUUID()}`;
  runRegistry.add(token, entry);
  return { jobId, entry, token };
}
const ask = (deps2: TranslateDeps, token: string, text: string) => bridgeTranslate(deps2, token, text, AbortSignal.timeout(30_000));
const one = async (sql: string, args: unknown[]): Promise<any> => (await env.admin.query(sql, args)).rows[0];
const improvedBlocks = async (jobId: string): Promise<number> => (await one('SELECT improved_blocks FROM jobs WHERE id = $1', [jobId])).improved_blocks;

describe('a refused string of a PDF run', () => {
  test('is repaired by the model, recorded under its subject, and a redelivered run pays for no turn again', async () => {
    const edit = PREFIX + REFUSED;
    provider = createFakeProvider([call('c1', 'propose_edit', { text: edit }), done]);
    const first = await startRun();
    const withModel = buildDeps();
    const engineBefore = engineCalls;
    expect(await ask(withModel, first.token, REFUSED)).toEqual({ status: 200, text: edit });
    const subject = subjectOf(REFUSED);
    expect(await one('SELECT subject_id, unit_id, outcome, improved_text, turns FROM improvements WHERE job_id = $1', [first.jobId]))
      .toEqual({ subject_id: subject, unit_id: null, outcome: 'improved', improved_text: edit, turns: 2 });
    expect((await env.admin.query('SELECT turn_index FROM improve_turns WHERE job_id = $1 AND subject_id = $2', [first.jobId, subject])).rowCount).toBe(2);
    expect(await improvedBlocks(first.jobId)).toBe(1);
    // It is a repair, not a kept string: the user's count of not fully translated strings does not include it.
    expect(first.entry.retained.size).toBe(0);
    expect(provider.requests).toHaveLength(2);
    expect((await one("SELECT count(*)::int AS n FROM ledger_events WHERE job_id = $1 AND stage = 'improve' AND event = 'settled'", [first.jobId])).n).toBe(2);
    runRegistry.remove(first.token);

    // The item is delivered again: a new run entry, the same job and item. Nothing is asked of the model or the engine.
    const second = redeliver(first.jobId, first.entry.held);
    const engineMid = engineCalls;
    expect(await ask(withModel, second.token, REFUSED)).toEqual({ status: 200, text: edit });
    expect(provider.requests).toHaveLength(2);
    expect(engineCalls).toBe(engineMid);
    expect(await improvedBlocks(first.jobId)).toBe(1);
    expect(engineMid).toBeGreaterThan(engineBefore);
    runRegistry.remove(second.token);
  });

  test('a model that fails in any way leaves the string sentence by sentence, counted as not fully translated, and the job unharmed', async () => {
    provider = createFakeProvider([{ kind: 'http', status: 500 }]);
    const run = await startRun();
    const answer = await ask(buildDeps(), run.token, REFUSED);
    expect(answer.status).toBe(200);
    const text = (answer as { text: string }).text;
    // The first sentence was translated by the engine, the second lost its placeholder and kept its source text.
    expect(text).toContain(PREFIX + 'The first paragraph is here.');
    expect(text).toContain('The second one has {v1} in it.');
    expect(text).not.toContain(PREFIX + 'The second');
    expect([...run.entry.retained]).toEqual([REFUSED]);
    expect([...run.entry.unresolved]).toEqual([]);
    expect(await one('SELECT outcome, improved_text FROM improvements WHERE job_id = $1', [run.jobId])).toMatchObject({ outcome: 'skipped', improved_text: null });
    expect(await improvedBlocks(run.jobId)).toBe(0);
    runRegistry.remove(run.token);
  });

  test('with no key the string goes to the sentences and the record says the provider is not configured', async () => {
    provider = null;
    const run = await startRun();
    const answer = await ask(buildDeps(), run.token, REFUSED);
    expect(answer.status).toBe(200);
    expect(await one('SELECT outcome, note FROM improvements WHERE job_id = $1', [run.jobId])).toEqual({ outcome: 'skipped', note: 'provider_not_configured' });
    expect(run.entry.retained.size).toBe(1);
    runRegistry.remove(run.token);
  });

  test('over the job cap the model is not called and the sentences answer', async () => {
    provider = createFakeProvider([call('c1', 'propose_edit', { text: PREFIX + REFUSED }), done]);
    capMicros = 1;
    const run = await startRun();
    const answer = await ask(buildDeps(), run.token, REFUSED);
    expect(answer.status).toBe(200);
    expect(provider.requests).toHaveLength(0);
    expect(run.entry.retained.size).toBe(1);
    runRegistry.remove(run.token);
  });

  test('a model that never answers is stopped by the time budget and the string still gets its answer', async () => {
    provider = createFakeProvider([{ kind: 'hang' }]);
    repairLimits.stringBudgetMs = 400;
    const run = await startRun();
    const started = Date.now();
    const answer = await ask(buildDeps(), run.token, REFUSED);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(answer.status).toBe(200);
    expect(run.entry.retained.size).toBe(1);
    runRegistry.remove(run.token);
  });

  test('an edit that loses the placeholder never reaches the answer', async () => {
    provider = createFakeProvider([call('c1', 'propose_edit', { text: PREFIX + 'The first paragraph is here. The second one has nothing in it.' }), done]);
    const run = await startRun();
    const answer = (await ask(buildDeps(), run.token, REFUSED)) as { text: string };
    expect(answer.text).toContain('{v1}');
    expect(await improvedBlocks(run.jobId)).toBe(0);
    runRegistry.remove(run.token);
  });

  test('a stale attempt writes nothing and gets the stale answer', async () => {
    provider = createFakeProvider([call('c1', 'propose_edit', { text: PREFIX + REFUSED }), done]);
    const run = await startRun();
    await env.admin.query("UPDATE pgboss.job SET retry_count = retry_count + 1 WHERE id = $1::uuid", [run.entry.held.itemId]);
    expect(await ask(buildDeps(), run.token, REFUSED)).toMatchObject({ status: 409 });
    expect(provider.requests).toHaveLength(0);
    expect((await env.admin.query('SELECT 1 FROM improvements WHERE job_id = $1', [run.jobId])).rowCount).toBe(0);
    runRegistry.remove(run.token);
  });

  test('an engine outage on a sentence is not kept source: the string is unanswered, nothing is marked, and the next delivery translates it in full without a second model turn', async () => {
    const text = 'First sentence is here. Second sentence is here. Third sentence is here.';
    provider = createFakeProvider([call('c1', 'propose_edit', { text }), done]);
    const first = await startRun();
    const withModel = buildDeps();
    engineMode = 'outage';
    expect(await ask(withModel, first.token, text)).toMatchObject({ status: 502 });
    expect([...first.entry.unresolved]).toEqual([text]);
    const marked = "SELECT count(*)::int AS n FROM ledger_events WHERE job_id = $1 AND stage = 'engine' AND error_code = 'kept_source'";
    expect((await one(marked, [first.jobId])).n).toBe(0);
    const turns = provider.requests.length;
    expect(turns).toBe(2);
    runRegistry.remove(first.token);

    engineMode = 'normal';
    const second = redeliver(first.jobId, first.entry.held);
    const answer = (await ask(withModel, second.token, text)) as { status: number; text: string };
    expect(answer.status).toBe(200);
    expect(answer.text).toBe(['First', 'Second', 'Third'].map((w) => `${PREFIX}${w} sentence is here.`).join(' '));
    expect(second.entry.retained.size).toBe(0);
    expect(provider.requests).toHaveLength(turns);
    runRegistry.remove(second.token);
  });
});
