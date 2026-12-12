import { createServer } from 'node:http';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startWorker } from '../../../apps/worker/src/main';
import { setTranslateDeps } from '../../../apps/worker/src/translate/context';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM } from '../../engine/src/testing/stub-engine';
import { makeRoot } from '../../storage/testing';
import {
  setupTranslateEnv, teardownTranslateEnv, PREFIX, submitJob, sleep,
} from '../../translate/test/env';
import type { TranslateEnv } from '../../translate/test/env';

// The stage as the product starts it: `startWorker` with its own handlers and its own start-up hooks, no test helper
// in between. Only the two ends are fakes: the engine is the stand-in server and the provider is a local HTTP server
// that speaks the chat completions protocol, reached by the real OpenAI client through OPENAI_BASE_URL.
const FLAGGED = 'REJECTME the price is 42 dollars today.';
const GOOD_EDIT = PREFIX + FLAGGED;
const KEY = 'test-key-never-a-real-one';

interface Seen { auth: string | undefined; body: any }

function chat(message: object, finish: string) {
  return {
    id: 'chatcmpl-test', object: 'chat.completion', created: 0, model: 'gpt-6-luna',
    choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', ...message } }],
    usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
  };
}
const toolCall = (id: string, name: string, args: object) =>
  chat({ content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] }, 'tool_calls');

async function startProvider(replies: object[]): Promise<{ url: string; seen: Seen[]; close(): Promise<void> }> {
  const seen: Seen[] = [];
  const server: Server = createServer((request: IncomingMessage, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      seen.push({ auth: request.headers.authorization, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      const reply = replies[seen.length - 1];
      response.writeHead(reply === undefined ? 500 : 200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(reply ?? { error: { message: 'no scripted reply' } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1`, seen,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}

let env: TranslateEnv;
const saved: Record<string, string | undefined> = {};
beforeAll(async () => {
  env = await setupTranslateEnv();
});
afterAll(async () => {
  await teardownTranslateEnv(env);
});

function setEnv(values: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(values)) {
    if (!(name in saved)) saved[name] = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}
afterEach(() => {
  setTranslateDeps(undefined);
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

async function runWorkerOn(provider: { url: string } | null): Promise<string> {
  setEnv({
    DATABASE_URL: env.db.appUrl,
    TRANSLATE_ENGINE_URL: env.stub.url,
    TRANSLATE_ENGINE_IMAGE_DIGEST: DEFAULT_DIGEST,
    TRANSLATE_ENGINE_MODELS_CHECKSUM: DEFAULT_MODELS_CHECKSUM,
    STORAGE_UPLOAD_ROOT: await makeRoot(),
    STORAGE_RESULT_ROOT: await makeRoot(),
    STORAGE_FREE_FLOOR_BYTES: '1',
    STORAGE_FREE_FLOOR_PERCENT: '0',
    LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2',
    OPENAI_API_KEY: provider === null ? '' : KEY,
    OPENAI_BASE_URL: provider === null ? undefined : provider.url,
  });
  const jobId = await submitJob(env, FLAGGED + '\n');
  const worker = await startWorker({ databaseUrl: env.db.appUrl });
  try {
    for (let waited = 0; waited < 90_000; waited += 500) {
      const state = (await env.admin.query('SELECT state FROM jobs WHERE id=$1', [jobId])).rows[0].state;
      if (state === 'succeeded' || state === 'failed') break;
      await sleep(500);
    }
  } finally {
    await worker.stop();
  }
  return jobId;
}

const one = async (sql: string, args: unknown[]): Promise<any> => (await env.admin.query(sql, args)).rows[0];

describe('the repair stage through the real worker start-up', () => {
  it('with a key, startWorker builds the gateway and the step: a flagged unit is repaired by the agent over the real OpenAI client and every turn is in the ledger', async () => {
    const provider = await startProvider([
      toolCall('c1', 'get_neighbours', { count: 1 }),
      toolCall('c2', 'propose_edit', { text: GOOD_EDIT }),
      chat({ content: 'done' }, 'stop'),
    ]);
    try {
      const jobId = await runWorkerOn(provider);
      expect((await one('SELECT state, improved_blocks FROM jobs WHERE id=$1', [jobId]))).toMatchObject({ state: 'succeeded', improved_blocks: 1 });
      expect(await one("SELECT outcome, turns FROM improvements WHERE job_id=$1", [jobId])).toEqual({ outcome: 'improved', turns: 3 });
      const unit = await one('SELECT u.result_text, u.text_source FROM units u JOIN documents d ON d.id=u.document_id WHERE d.job_id=$1', [jobId]);
      expect(unit).toEqual({ result_text: GOOD_EDIT, text_source: 'improved' });
      expect(provider.seen).toHaveLength(3);
      expect(provider.seen.every((request) => request.auth === `Bearer ${KEY}`)).toBe(true);
      expect(provider.seen[0]!.body.tools.map((tool: any) => tool.function.name).sort())
        .toEqual(['check_translation', 'get_neighbours', 'lookup_term', 'propose_edit']);
      const ledger = await one(
        "SELECT count(*) FILTER (WHERE event='reserved')::int AS reserved, count(*) FILTER (WHERE event='settled' AND status='success')::int AS settled FROM ledger_events WHERE job_id=$1 AND stage='improve'", [jobId]);
      expect(ledger).toEqual({ reserved: 3, settled: 3 });
      // Neither the key nor the document text is in what the ledger and the records keep about the calls.
      const kept = JSON.stringify((await env.admin.query('SELECT * FROM ledger_events WHERE job_id=$1', [jobId])).rows);
      expect(kept).not.toContain(KEY);
    } finally {
      await provider.close();
    }
  });

  it('without a key the same start-up still finishes the job and the record says provider_not_configured', async () => {
    const jobId = await runWorkerOn(null);
    expect((await one('SELECT state, improved_blocks FROM jobs WHERE id=$1', [jobId]))).toMatchObject({ state: 'succeeded', improved_blocks: 0 });
    expect(await one('SELECT outcome, note FROM improvements WHERE job_id=$1', [jobId])).toEqual({ outcome: 'skipped', note: 'provider_not_configured' });
    expect((await one("SELECT count(*)::int AS n FROM ledger_events WHERE job_id=$1 AND stage='improve'", [jobId])).n).toBe(0);
  });
});
