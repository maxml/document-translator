import { startThresholds } from '../../accepted-translation/src';
import { toRows } from '../../document-model/src';
import { readDocument } from '../../formats/src';
import { setupQueueEnv, teardownQueueEnv, enqueueIn, itemRows, sleep } from '../../queue/test/queue-helpers';
import type { QueueEnv } from '../../queue/test/queue-helpers';
import { insertJobAt } from '../../db/test/helpers/rows';
import { createMemo } from '../../memo/src';
import { createEngineAdapter } from '../../engine/src/adapter';
import { startStubEngine, DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM } from '../../engine/src/testing/stub-engine';
import type { StubEngine } from '../../engine/src/testing/stub-engine';
import { createFileStore } from '../../storage/src';
import type { FileStore } from '../../storage/src';
import { makeRoot, removeRoots, roomyOptions } from '../../storage/testing';
import { handleFinalize, handlePrepare, handleUnit, registerTranslateStages } from '../src';
import type { TranslateDeps } from '../src';

export interface TranslateEnv extends QueueEnv {
  stub: StubEngine;
  store: FileStore;
  resultStore: FileStore;
  deps: TranslateDeps;
  memoApp: any;
}

/** A Cyrillic word the stub puts in front of every answer, so the check sees a translated text. */
export const PREFIX = String.fromCodePoint(0x43f, 0x435, 0x440, 0x435, 0x43a, 0x43b, 0x430, 0x434) + ': ';

export const IDENTITY = { engineId: 'libretranslate', imageDigest: DEFAULT_DIGEST, modelVersion: 'libretranslate 1.10.0' };

export async function setupTranslateEnv(over: Partial<TranslateDeps> = {}, deadlineEnv: Record<string, string> = {}): Promise<TranslateEnv> {
  // The real check reads its thresholds from the process, started once at start-up; these are the shipped values.
  startThresholds({ LENGTH_RATIO_MIN_INPUT_CHARS: '40', LENGTH_RATIO_FLOOR: '0.6', LENGTH_RATIO_CEILING: '1.6', LOW_CONFIDENCE_SHARE: '0.2' });
  const base = await setupQueueEnv({
    deadlineEnv: { MEMO_CLAIM_LEASE_S: '3', ENGINE_TIMEOUT_S: '1', ENGINE_RETRIES: '0', ENGINE_BACKOFF_S: '0.5', ...deadlineEnv },
  });
  const stub = await startStubEngine();
  const engine = createEngineAdapter({
    baseUrl: stub.url, imageDigest: DEFAULT_DIGEST, modelsChecksum: DEFAULT_MODELS_CHECKSUM,
    timeoutMs: 1000, retries: 0,
  });
  const memo = createMemo({ db: base.app, leaseMs: 3000, pollIntervalMs: 100 });
  stub.on('POST /translate', (request: any) => {
    const q = String((request.body as any).q);
    return { status: 200, json: { translatedText: PREFIX + (q.includes('REJECTME') ? q + ' 99' : q) } };
  });
  const store = await createFileStore(roomyOptions(await makeRoot()));
  const resultStore = await createFileStore(roomyOptions(await makeRoot()));
  // The stages come from the package's own registration, the call the worker makes, never from a test helper.
  const deps: TranslateDeps = registerTranslateStages({
    db: base.app, queue: base.queue, memo, engine, store, resultStore, deadlines: base.deadlines, identity: IDENTITY,
    capMicros: 1_000_000, lowConfidenceShare: 0.2, ...over,
  });
  return { ...base, stub, store, resultStore, deps, memoApp: base.app };
}

export async function teardownTranslateEnv(env: TranslateEnv | undefined): Promise<void> {
  if (!env) return;
  await env.stub.close();
  await removeRoots();
  await teardownQueueEnv(env);
}

/**
 * What the intake leaves behind for a Markdown file: a `queued` job with its document and blocks, and the prepare
 * item that names the job only. (The end-to-end test with the real intake lives in apps/worker.)
 */
export async function submitJob(env: TranslateEnv, markdown: string, over: Record<string, unknown> = {}): Promise<string> {
  const jobId = await insertJobAt(env.admin, 'queued', over);
  const { document, blocks } = toRows(readDocument({ bytes: Buffer.from(markdown, 'utf8'), name: 'README.md' }));
  const row = await env.admin.query('INSERT INTO documents (job_id, meta) VALUES ($1, $2::jsonb) RETURNING id', [jobId, JSON.stringify(document.meta)]);
  for (const b of blocks) {
    await env.admin.query(
      `INSERT INTO blocks (document_id, position, block_key, kind, source_text, locator, timing, protected_spans, translations)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb)`,
      [row.rows[0].id, b.position, b.blockKey, b.kind, b.sourceText, JSON.stringify(b.locator), b.timing === null ? null : JSON.stringify(b.timing),
        JSON.stringify(b.protectedSpans), JSON.stringify(b.translations)],
    );
  }
  await enqueueIn(env, { kind: 'prepare', data: { jobId } });
  return jobId;
}

const RUN = { prepare: handlePrepare, finalize: handleFinalize } as const;

/** Fetches every waiting item of a kind and runs the handler on each, one after the other. Returns how many ran. */
export async function drain(env: TranslateEnv, kind: 'prepare' | 'unit' | 'finalize', deps = env.deps): Promise<number> {
  let n = 0;
  for (;;) {
    const held = await env.queue.fetch(kind);
    if (held === null) return n;
    n++;
    if (kind === 'unit') await handleUnit(deps, held, new AbortController().signal);
    else await RUN[kind](deps, held);
  }
}

/** The whole job: prepare, every unit, finalize. */
export async function runJob(env: TranslateEnv): Promise<void> {
  await drain(env, 'prepare');
  await drain(env, 'unit');
  await drain(env, 'finalize');
}

export async function ledgerOf(env: TranslateEnv, jobId: string): Promise<{ reserved: number; settled: number; settledOk: number }> {
  const r = await env.admin.query(
    "SELECT count(*) FILTER (WHERE event='reserved')::int AS reserved, count(*) FILTER (WHERE event='settled')::int AS settled, count(*) FILTER (WHERE event='settled' AND status='success')::int AS ok FROM ledger_events WHERE job_id=$1",
    [jobId]);
  return { reserved: r.rows[0].reserved, settled: r.rows[0].settled, settledOk: r.rows[0].ok };
}

export async function outputOf(env: TranslateEnv, jobId: string): Promise<string | null> {
  const r = await env.admin.query('SELECT output_key FROM documents WHERE job_id=$1', [jobId]);
  const key = r.rows[0]?.output_key;
  if (!key) return null;
  const { storageKey } = require('../../storage/src');
  const chunks: Buffer[] = [];
  for await (const c of await env.resultStore.get(storageKey(key))) chunks.push(Buffer.from(c));
  return Buffer.concat(chunks).toString('utf8');
}

export { itemRows, sleep };
