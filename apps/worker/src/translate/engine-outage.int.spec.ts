// C-4. Goes to apps/worker/src/translate/engine-outage.int.spec.ts
// The translation engine is away for 25 s in the middle of a Markdown job (a killed container; the real image needed
// 12 to 17 s from start to a healthy answer, measured on this machine). Real runtime, real handlers, shipped caps.
// Property at the failure count: an engine that cannot be reached is an outage of a dependency, not a fault of the unit,
// so an outage far inside the job's deadline must not end the job.
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { startThresholds } from '@document-translator/accepted-translation';
import { createEngineAdapter } from '@document-translator/engine';
import { createIntake } from '@document-translator/intake';
import { createMemo } from '@document-translator/memo';
import { createPlans } from '@document-translator/plans';
import { registerTranslateStages } from '@document-translator/translate';
import { createFileStore } from '@document-translator/storage';
import { DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM, startStubEngine } from '../../../../packages/engine/src/testing/stub-engine';
import { ensureAccount } from '../../../../packages/db/test/helpers/rows';
import { setupQueueEnv, teardownQueueEnv } from '../../../../packages/queue/test/queue-helpers';
import type { QueueEnv } from '../../../../packages/queue/test/queue-helpers';
import { makeRoot, removeRoots, roomyOptions } from '../../../../packages/storage/testing';
import { workerHandlers } from '../generated/handlers';
import { startRuntime } from '../runtime';
import { setTranslateDeps } from './context';

const PREFIX = String.fromCodePoint(0x43f, 0x435, 0x440, 0x435, 0x43a, 0x43b, 0x430, 0x434) + ': ';
let OUTAGE_MS = 25_000;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let env: QueueEnv;
let stub: Awaited<ReturnType<typeof startStubEngine>>;
let plans: ReturnType<typeof createPlans>;
let runtime: ReturnType<typeof startRuntime> | undefined;
let outageUntil = 0;
let answered = 0;

beforeAll(async () => {
  env = await setupQueueEnv();
  stub = await startStubEngine();
  stub.on('POST /translate', (request: any) => {
    if (Date.now() < outageUntil) return { status: 503, json: { error: 'engine is starting' } };
    answered++;
    // The outage begins after the second unit: the job is in the middle of its work.
    if (answered === 2 && outageUntil === 0) outageUntil = Date.now() + OUTAGE_MS;
    return { status: 200, json: { translatedText: PREFIX + String(request.body.q) } };
  });
  plans = createPlans({ databaseUrl: env.db.appUrl });
  startThresholds({ LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2' });
});
afterAll(async () => {
  await runtime?.stop();
  setTranslateDeps(undefined);
  await plans?.close();
  await stub?.close();
  await teardownQueueEnv(env);
  await removeRoots();
});

/** Runs one job through an engine that is away for `outageMs` after its second answer. */
async function jobThroughOutage(outageMs: number, polls: number, oneUnitFromStart = false): Promise<void> {
  await runtime?.stop();
  runtime = undefined;
  OUTAGE_MS = outageMs;
  outageUntil = 0;
  answered = 0;
  const store = await createFileStore(roomyOptions(await makeRoot()));
  const resultStore = await createFileStore(roomyOptions(await makeRoot()));
  setTranslateDeps(registerTranslateStages({
    db: env.app, queue: env.queue, memo: createMemo({ db: env.app, leaseMs: 30_000, pollIntervalMs: 100 }),
    engine: createEngineAdapter({ baseUrl: stub.url, imageDigest: DEFAULT_DIGEST, modelsChecksum: DEFAULT_MODELS_CHECKSUM, timeoutMs: 5000, retries: 1 }),
    store, resultStore, deadlines: env.deadlines,
    identity: { engineId: 'libretranslate', imageDigest: DEFAULT_DIGEST, modelVersion: 'libretranslate test' },
    capMicros: 1_000_000, lowConfidenceShare: 0.2,
  }));
  const intake = createIntake({
    db: env.app, queue: env.queue, store, resultStore, plans, deadlines: env.deadlines,
    languages: async () => [{ code: 'en', name: 'English', targets: ['uk'] }],
  });
  const account = { accountId: randomUUID() };
  await ensureAccount(env.admin, account.accountId);
  const words = oneUnitFromStart ? ['only'] : ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
  const { jobId } = await intake.intakeFile(account, {
    stream: Readable.from([Buffer.from(words.map((w) => `This is the ${w} paragraph of the document number ${outageMs}.`).join('\n\n') + '\n')]),
    declaredName: 'a.md', declaredType: 'text/markdown', sourceLanguage: 'en', targetLanguage: 'uk', idempotencyKey: randomUUID(),
  });
  // One unit meets the outage from its first request, so that this one item is asked again and again.
  if (oneUnitFromStart) outageUntil = Date.now() + outageMs;
  // The shipped caps: an empty environment gives the defaults of caps.ts.
  runtime = startRuntime({ queue: env.queue, db: env.app, handlers: workerHandlers, deadlines: env.deadlines, env: {} });
  const read = async (): Promise<{ state: string; error_code: string | null }> =>
    (await env.admin.query('SELECT state, error_code FROM jobs WHERE id = $1', [jobId])).rows[0];
  let job = await read();
  for (let i = 0; i < polls && job.state !== 'succeeded' && job.state !== 'failed'; i++) { await sleep(500); job = await read(); }
  const ended = Date.now();
  // eslint-disable-next-line no-console
  console.log(`OUTAGE job=${JSON.stringify(job)} ended ${((ended - (outageUntil - OUTAGE_MS)) / 1000).toFixed(1)} s after the outage began; supervision=${env.deadlines.base.QUEUE_SUPERVISION_INTERVAL_S}`);
  expect(outageUntil).toBeGreaterThan(0);
  expect(job).toEqual({ state: 'succeeded', error_code: null });
}

test('a job survives an engine that is away for 25 seconds', () => jobThroughOutage(25_000, 180), 120_000);

// The waits between attempts grow (5, 10, 20, 30 s), so an outage of this length is met by at least five attempts. An
// engine that was not reached must count as no loss however often it is asked: five losses would end the job.
test('a unit survives an engine that is away for 80 seconds, more attempts than the loss bound', () => jobThroughOutage(80_000, 360, true), 240_000);
