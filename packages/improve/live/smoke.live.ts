import { createGateway, createOpenAiProvider, MODEL_PRICES } from '@document-translator/llm';
import {
  setupTranslateEnv, teardownTranslateEnv, submitJob, drain,
} from '../../translate/test/env';
import type { TranslateEnv } from '../../translate/test/env';
import { createImproveStep } from '../src/step';

// A short document run through the real worker handlers with the real OpenAI provider, a stub engine and a throwaway
// database. Two sentences get a wrong number from the stub engine, so the unit check flags them and the agent is asked
// to repair them. The spend limit is enforced by the ledger cap below, not by this file's good behaviour.
const LIVE = process.env.LIVE_SMOKE === '1';
const KEY = process.env.OPENAI_API_KEY?.trim() ?? '';
const MODEL = process.env.LLM_MODEL?.trim() || 'gpt-6-luna';
/** Hard limit: one cent. The gateway refuses any call whose worst-case cost would pass it. */
const CAP_MICROS = 10_000;
const DOCUMENT = [
  'REJECTME the invoice total is 42 dollars today.',
  'This sentence is clean and has nothing wrong with it.',
  'REJECTME the meeting starts at 9 in room 12.',
].join('\n\n') + '\n';

let env: TranslateEnv;
beforeAll(async () => {
  if (!LIVE || KEY === '') throw new Error('the live smoke needs LIVE_SMOKE=1 and OPENAI_API_KEY in the environment');
  env = await setupTranslateEnv();
});
afterAll(async () => {
  await teardownTranslateEnv(env);
});

it('repairs flagged sentences with a real model through the gateway, under a one-cent cap', async () => {
  const gateway = createGateway({
    provider: createOpenAiProvider({ apiKey: KEY }),
    fencedWrite: (held: any, fn: any, options: any) => env.queue.fencedWrite(held, fn, options),
    model: MODEL,
    prices: MODEL_PRICES as any,
    capMicros: CAP_MICROS,
    timeoutMs: 60_000,
    retries: 1,
    backoffMs: 2000,
  });
  const deps = { ...env.deps, postEngine: createImproveStep({ gateway, db: env.app, maxTurns: 4, runTimeoutMs: 240_000 }) };
  const jobId = await submitJob(env, DOCUMENT);
  await drain(env, 'prepare', deps);
  await drain(env, 'unit', deps);
  await drain(env, 'finalize', deps);

  const job = (await env.admin.query('SELECT state, improved_blocks FROM jobs WHERE id=$1', [jobId])).rows[0];
  const rows = (await env.admin.query("SELECT outcome, note, turns FROM improvements WHERE job_id=$1 ORDER BY created_at", [jobId])).rows;
  const ledger = (await env.admin.query(
    "SELECT count(*) FILTER (WHERE event='reserved')::int AS reserved, count(*) FILTER (WHERE event='settled' AND status='success')::int AS ok, coalesce(sum(cost_micros),0)::int AS cost_micros, coalesce(sum(tokens_in),0)::int AS tokens_in, coalesce(sum(tokens_out),0)::int AS tokens_out FROM ledger_events WHERE job_id=$1 AND stage='improve'",
    [jobId])).rows[0];
  const turns = (await env.admin.query('SELECT answer FROM improve_turns WHERE job_id=$1', [jobId])).rows;
  const toolsCalled = turns.flatMap((t) => (t.answer.toolCalls as Array<{ name: string }>).map((c) => c.name));
  process.stdout.write('LIVE SMOKE RESULT ' + JSON.stringify({ model: MODEL, job, improvements: rows, ledger, toolsCalled }) + '\n');

  expect(job.state).toBe('succeeded');
  expect(rows).toHaveLength(2);
  expect(ledger.ok).toBeGreaterThan(0);
  expect(toolsCalled.length).toBeGreaterThan(0);
  expect(ledger.cost_micros).toBeLessThanOrEqual(CAP_MICROS);
});
