import {
  setupTranslateEnv, teardownTranslateEnv, submitJob, drain, runJob, ledgerOf, outputOf, itemRows, sleep,
} from '../test/env';
import type { TranslateEnv } from '../test/env';
import { handleUnit } from './index';

const README = [
  '# Acme Widget',
  '',
  'Acme Widget is a small library. It ships 3 builds and needs `node >= 20` to run.',
  '',
  'See the [install guide](https://example.test/install) for details.',
  '',
  '## Usage',
  '',
  '- Call `widget.start()` first',
  '- Then wait 250 ms',
  '',
  '```js',
  'const w = require("widget");',
  'w.start();',
  '```',
  '',
  'Released under the MIT license.',
  '',
].join('\n');

let env: TranslateEnv;
beforeAll(async () => {
  env = await setupTranslateEnv();
});
afterAll(async () => {
  await teardownTranslateEnv(env);
});

const calls = (): number => env.stub.count('/translate');
const state = async (jobId: string): Promise<string> => (await env.admin.query('SELECT state FROM jobs WHERE id=$1', [jobId])).rows[0].state;
const unitRows = async (jobId: string): Promise<any[]> =>
  (await env.admin.query('SELECT u.* FROM units u JOIN documents d ON d.id=u.document_id WHERE d.job_id=$1 ORDER BY position', [jobId])).rows;

describe('translation stage on a real README', () => {
  let firstOutput: string | null = null;

  it('translates the README through prepare, unit and finalize, one engine call and one ledger pair per unit', async () => {
    const jobId = await submitJob(env, README);
    await runJob(env);
    expect(await state(jobId)).toBe('succeeded');
    const units = await unitRows(jobId);
    expect(units.every((u) => u.result_text !== null)).toBe(true);
    const engineUnits = units.filter((u) => u.text_source === 'engine');
    expect(engineUnits.length).toBeGreaterThan(3);
    expect(calls()).toBe(engineUnits.length);
    const ledger = await ledgerOf(env, jobId);
    expect(ledger).toEqual({ reserved: calls(), settled: calls(), settledOk: calls() });
    const events = (await env.admin.query("SELECT payload FROM job_events WHERE job_id=$1 AND kind='unit_done' ORDER BY seq", [jobId])).rows;
    expect(events).toHaveLength(units.length);
    firstOutput = await outputOf(env, jobId);
    process.stdout.write('--- translated output (stub engine) ---\n' + firstOutput + '\n--- end ---\n');
    expect(firstOutput).toContain('uk: Acme Widget');
    expect(firstOutput).toContain('`node >= 20`');
    expect(firstOutput).toContain('(https://example.test/install)');
    expect(firstOutput).toContain('const w = require("widget");');
    expect(firstOutput).not.toContain('uk: const w');
  });

  it('a second identical job makes zero engine calls and writes no ledger row', async () => {
    const before = calls();
    const jobId = await submitJob(env, README);
    await runJob(env);
    expect(await state(jobId)).toBe('succeeded');
    expect(calls()).toBe(before);
    expect(await ledgerOf(env, jobId)).toEqual({ reserved: 0, settled: 0, settledOk: 0 });
    const sources = new Set((await unitRows(jobId)).map((u) => u.text_source));
    expect(sources.has('engine')).toBe(false);
    expect(sources.has('memo')).toBe(true);
    expect(await outputOf(env, jobId)).toBe(firstOutput);
  });

  it('a rejected answer is kept as source, flagged, never stored in the memo, and the job is low confidence', async () => {
    const rejecting = { ...env.deps, check: (_u: any, answer: string) => (answer.includes('REJECTME') ? { ok: false as const, reason: 'numbers_differ' } : { ok: true as const }) };
    const md = 'REJECTME the price is 42 dollars today.\n';
    const memoBefore = (await env.admin.query('SELECT count(*)::int AS n FROM translation_memo')).rows[0].n;
    const run = async (): Promise<string> => {
      const jobId = await submitJob(env, md);
      await drain(env, 'prepare', rejecting);
      await drain(env, 'unit', rejecting);
      await drain(env, 'finalize', rejecting);
      return jobId;
    };
    const before = calls();
    const jobId = await run();
    expect(await state(jobId)).toBe('succeeded');
    const units = await unitRows(jobId);
    expect(units.map((u) => u.flag)).toEqual(['kept_source']);
    expect(units[0].result_text).toContain('REJECTME the price is 42 dollars today.');
    expect(units[0].result_text).not.toContain('uk:');
    expect(await outputOf(env, jobId)).toContain('REJECTME the price is 42 dollars today.');
    expect(await outputOf(env, jobId)).not.toContain('uk: REJECTME');
    expect((await env.admin.query('SELECT count(*)::int AS n FROM translation_memo')).rows[0].n).toBe(memoBefore);
    const job = (await env.admin.query('SELECT low_confidence, low_confidence_count FROM jobs WHERE id=$1', [jobId])).rows[0];
    expect(job).toEqual({ low_confidence: true, low_confidence_count: 1 });
    expect(await ledgerOf(env, jobId)).toEqual({ reserved: 1, settled: 1, settledOk: 1 });
    // The same text again is not a memo hit: the engine is called a second time.
    await run();
    expect(calls()).toBe(before + 2);
  });

  it('a kill inside an engine call is resent once, settled units are not resent, and the stale attempt writes nothing', async () => {
    const md = ['Alpha paragraph number one.', 'Beta paragraph number two.', 'Gamma paragraph number three.', 'Delta paragraph number four.'].join('\n\n') + '\n';
    const callsBefore = calls();
    const jobId = await submitJob(env, md);
    await drain(env, 'prepare');
    const total = (await unitRows(jobId)).length;
    expect(total).toBe(4);
    const items = await itemRows(env, 'unit', jobId);
    expect(items).toHaveLength(total);

    // Unit 1 completes normally; unit 2 is "killed" after the engine answered: its handler never goes on.
    const first = await env.queue.fetch('unit');
    await handleUnit(env.deps, first, new AbortController().signal);
    const second = await env.queue.fetch('unit');
    let release!: () => void;
    const hang = new Promise<void>((r) => { release = r; });
    let inFlight!: () => void;
    const reached = new Promise<void>((r) => { inFlight = r; });
    const abandoned = handleUnit({ ...env.deps, afterEngineCall: async () => { inFlight(); await hang; } }, second, new AbortController().signal);
    abandoned.catch(() => undefined);
    await reached;
    expect(calls() - callsBefore).toBe(2);

    // The item expires and is delivered again with a higher retry count.
    await env.admin.query("UPDATE pgboss.job SET state='retry', retry_count = retry_count + 1, start_after = now() WHERE id=$1", [second.itemId]);
    const doneBefore = (await unitRows(jobId)).filter((u) => u.result_text !== null).length;
    expect(doneBefore).toBe(1);
    await drain(env, 'unit');
    await drain(env, 'finalize');
    expect(await state(jobId)).toBe('succeeded');
    // Three units were still to do; the killed one is resent once: total calls for the job = units + 1.
    expect(calls() - callsBefore).toBe(total + 1);
    expect(await ledgerOf(env, jobId)).toEqual({ reserved: total + 1, settled: total, settledOk: total });

    // The abandoned handler wakes up after the job is finished: its fenced write is refused and changes nothing.
    const snapshot = JSON.stringify([await unitRows(jobId), (await env.admin.query('SELECT seq FROM job_events WHERE job_id=$1', [jobId])).rows, await ledgerOf(env, jobId)]);
    release();
    await expect(abandoned).rejects.toMatchObject({ code: 'stale_attempt' });
    await sleep(100);
    const after = JSON.stringify([await unitRows(jobId), (await env.admin.query('SELECT seq FROM job_events WHERE job_id=$1', [jobId])).rows, await ledgerOf(env, jobId)]);
    expect(after).toBe(snapshot);
  });
});
