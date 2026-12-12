// C-3. Goes to apps/worker/src/pdf/pdf-never-asked.int.spec.ts
// The engine writes a readable PDF in the source language when its translator command never reached the bridge (killed
// before its marker, no marker directory, exit 2 or 3). No marker, no bridge call: the supervisor says `done`.
// Property at the handler, where the job becomes `succeeded`: a run in which the bridge was asked for nothing is not a
// translation, so the job must not end as succeeded with nothing reported.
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
import type { PdfEngineClient } from './client';
import { handlePdfRun } from './run';

const SOURCE = Buffer.from(
  '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [10 0 R] /Count 1 >> endobj\n' +
  '10 0 obj << /Type /Page /Parent 2 0 R /Contents 11 0 R >> endobj\n11 0 obj << /Length 60 >> stream\n' +
  'BT /F1 12 Tf 72 720 Td (The queue holds jobs until a worker is free) Tj ET\nendstream endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n',
);

let env: QueueEnv;
let stub: Awaited<ReturnType<typeof startStubEngine>>;
let plans: ReturnType<typeof createPlans>;
beforeAll(async () => {
  env = await setupQueueEnv({ kinds: ['pdf-run', 'prepare', 'unit', 'finalize'] });
  stub = await startStubEngine();
  plans = createPlans({ databaseUrl: env.db.appUrl });
  startThresholds({ LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2' });
});
afterAll(async () => {
  await plans?.close();
  await stub?.close();
  await teardownQueueEnv(env);
  await removeRoots();
});

test('a PDF that came back untouched, with no string ever asked of the bridge, does not end as a clean success', async () => {
  const store = await createFileStore(roomyOptions(await makeRoot()));
  const resultStore = await createFileStore(roomyOptions(await makeRoot()));
  const deps = registerTranslateStages({
    db: env.app, queue: env.queue, memo: createMemo({ db: env.app, leaseMs: 30_000, pollIntervalMs: 100 }),
    engine: createEngineAdapter({ baseUrl: stub.url, imageDigest: DEFAULT_DIGEST, modelsChecksum: DEFAULT_MODELS_CHECKSUM, timeoutMs: 5000, retries: 0 }),
    store, resultStore, deadlines: env.deadlines,
    identity: { engineId: 'libretranslate', imageDigest: DEFAULT_DIGEST, modelVersion: 'libretranslate test' },
    capMicros: 1_000_000, lowConfidenceShare: 0.2,
  });
  const intake = createIntake({
    db: env.app, queue: env.queue, store, resultStore, plans, deadlines: env.deadlines,
    languages: async () => [{ code: 'en', name: 'English', targets: ['uk'] }],
  });
  const account = { accountId: randomUUID() };
  await ensureAccount(env.admin, account.accountId);
  const { jobId } = await intake.intakeFile(account, {
    stream: Readable.from([SOURCE]), declaredName: 'doc.pdf', declaredType: 'application/pdf',
    sourceLanguage: 'en', targetLanguage: 'uk', idempotencyKey: randomUUID(),
  });
  const client: PdfEngineClient = {
    start: async () => 'started',
    status: async () => ({ state: 'done', code: null, pages: 1, pid: 1 }),
    output: async () => SOURCE, // the source file itself, readable, same page count
    end: async () => undefined,
  };
  const held = await env.queue.fetch('pdf-run');
  expect(held).not.toBeNull();
  // Refusing the result by throwing (the item is delivered again) and failing the job are both fine.
  await handlePdfRun(deps, client, held!, new AbortController().signal, { pollMs: 10, busyWaitMs: 10 }).catch(() => undefined);
  const job = (await env.admin.query('SELECT state, low_confidence FROM jobs WHERE id = $1', [jobId])).rows[0];
  expect(job).not.toEqual({ state: 'succeeded', low_confidence: false });
});
