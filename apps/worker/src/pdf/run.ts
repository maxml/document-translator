import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import type { HeldAttempt } from '@document-translator/queue';
import { StorageError, newStorageKey, storageKey } from '@document-translator/storage';
import type { TranslateDeps } from '@document-translator/translate';
import { RunLostError } from './client';
import type { PdfEngineClient } from './client';
import { keptReport } from './kept';
import { logPdfRun, runIdOf } from './log';
import { notSentReport } from './not-sent';
import { newRun, runRegistry } from './registry';
import { judgePdfRun } from './verdict';

// The codes the engine service reports that end the job. Anything else it reports is treated as a failed engine.
const PERMANENT_CODES = new Set([
  'pdf_corrupt',
  'pdf_encrypted',
  'pdf_scanned',
  'pdf_too_many_pages',
  'pdf_engine_failed',
  'pdf_engine_timeout',
  'pdf_output_invalid',
]);

export interface PdfRunOptions {
  /** How often the run is looked at, in milliseconds. */
  pollMs?: number;
  /** How long to wait before asking again when every slot of the engine service is taken. */
  busyWaitMs?: number;
}

interface JobRow {
  state: string;
  sourceLanguage: string | null;
  targetLanguage: string;
}

async function loadJobAndDocument(deps: TranslateDeps, jobId: string): Promise<{ job: JobRow; documentId: string }> {
  const jobs = (await deps.db.$queryRaw`
    SELECT state, source_language AS "sourceLanguage", target_language AS "targetLanguage" FROM jobs WHERE id = ${jobId}::uuid`) as JobRow[];
  const documents = (await deps.db.$queryRaw`SELECT id::text AS "id" FROM documents WHERE job_id = ${jobId}::uuid`) as Array<{ id: string }>;
  if (jobs[0] === undefined || documents[0] === undefined) throw new Error(`job ${jobId} has no document`);
  return { job: jobs[0], documentId: documents[0].id };
}

async function failJob(deps: TranslateDeps, held: HeldAttempt, jobId: string, code: string): Promise<void> {
  await deps.queue.fencedWrite(held, async (tx) => {
    await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'failed', ${code}::text)`;
    await deps.queue.complete(tx, held);
  }, { rows: 3 });
}

async function readUpload(deps: TranslateDeps, jobId: string): Promise<Buffer> {
  const rows = (await deps.db.$queryRaw`SELECT storage_key AS "key" FROM uploads WHERE job_id = ${jobId}::uuid`) as Array<{ key: string }>;
  if (rows[0] === undefined) throw new Error(`job ${jobId} has no upload`);
  const chunks: Buffer[] = [];
  for await (const chunk of await deps.store.get(storageKey(rows[0].key))) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks);
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => { signal.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = (): void => { clearTimeout(timer); reject(signal.reason); };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * A `pdf-run` item: the one engine run of a PDF job. The engine service starts one child for it, under a token the
 * bridge knows (registered here before the request, removed when the run ends), with a deadline that follows its page
 * count. The engine asks the bridge for each string; the strings go through the memo, the check and the engine of
 * the Markdown path. The result is the output file of a run the service has verified (it opens, and has the page count
 * of the input), written to the result store and named by `documents.output_key`, as finalize does. A killed worker
 * leaves an item that is delivered again: the new run ends the earlier child of the job at the service, and the memo
 * answers every string already stored, so none of them reaches the engine twice.
 */
export async function handlePdfRun(
  deps: TranslateDeps,
  client: PdfEngineClient,
  held: HeldAttempt,
  signal: AbortSignal,
  options: PdfRunOptions = {},
): Promise<void> {
  const pollMs = options.pollMs ?? 1000;
  const busyWaitMs = options.busyWaitMs ?? 2000;
  const jobId = String(held.data.jobId);
  const { job, documentId } = await loadJobAndDocument(deps, jobId);
  if (job.state !== 'queued' && job.state !== 'running') {
    await deps.queue.fencedWrite(held, (tx) => deps.queue.complete(tx, held), { rows: 2 });
    return;
  }
  if (job.state === 'queued') {
    if (job.sourceLanguage === null) return failJob(deps, held, jobId, 'source_language_required');
    try {
      await deps.engine.checkPair({ source: job.sourceLanguage, target: job.targetLanguage }, AbortSignal.timeout(30000));
    } catch (error) {
      if ((error as { code?: unknown }).code === 'unsupported_language_pair') return failJob(deps, held, jobId, 'unsupported_language_pair');
      throw error;
    }
    await deps.queue.fencedWrite(held, async (tx) => {
      await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'running', NULL::text)`;
    }, { rows: 2 });
  }
  if (job.sourceLanguage === null) throw new Error(`job ${jobId} has no source language`);

  const bytes = await readUpload(deps, jobId);
  const token = randomUUID();
  const base = deps.deadlines.base;
  // The page limit the job was accepted under (a plan's snapshot) bounds the run, within the global ceiling.
  const limitRows = (await deps.db.$queryRaw`SELECT max_pdf_pages AS "pages" FROM job_limits WHERE job_id = ${jobId}::uuid`) as Array<{ pages: number }>;
  const maxPages = Math.min(base.PAGE_CEILING, limitRows[0]?.pages ?? base.PAGE_CEILING);
  const entry = newRun({ held, jobId, source: job.sourceLanguage, target: job.targetLanguage });
  runRegistry.add(token, entry);
  const runId = runIdOf(token);
  const startedAt = Date.now();
  logPdfRun('pdf_run_started', { jobId, runId, attempt: held.retryCount, pages_limit: maxPages, bytes: bytes.length });
  let output: Buffer;
  let keptLines: string[][] | null | undefined;
  try {
    // The token is registered before the request: a translator call can arrive as soon as the child starts.
    for (;;) {
      const started = await client.start({
        token, jobId, source: job.sourceLanguage, target: job.targetLanguage, bytes,
        startupS: base.PDF_STARTUP_S, perPageS: base.PDF_PER_PAGE_S, maxPages,
      }, signal);
      if (started === 'started') break;
      await sleep(busyWaitMs, signal);
    }
    for (;;) {
      const status = await client.status(token, signal);
      keptLines = status.kept_lines;
      if (status.state === 'done') break;
      if (status.state === 'failed') {
        const code = status.code ?? 'pdf_engine_failed';
        // A run the service ended itself because a newer run of the job replaced it: this delivery is stale.
        logPdfRun('pdf_run_failed', { jobId, runId, code, seconds: Math.round((Date.now() - startedAt) / 1000), asked: entry.asked.size, kept: entry.retained.size, unresolved: entry.unresolved.size });
        if (code === 'pdf_engine_aborted') throw new RunLostError(token);
        // A string the engine's translator command could not get answered: not a result, and not the document's fault.
        // The item is delivered again, and the memo answers every string already stored.
        if (code === 'pdf_translator_failed') throw new Error('the engine ended with strings its translator command could not get answered; the item is retried');
        return failJob(deps, held, jobId, PERMANENT_CODES.has(code) ? code : 'pdf_engine_failed');
      }
      await sleep(pollMs, signal);
    }
    output = await client.output(token, signal);
  } finally {
    runRegistry.remove(token);
    await client.end(token);
  }
  // The engine keeps the source text of a string it got no answer for and still writes a readable PDF. Such a file is
  // not a result: the item is delivered again, and the memo answers every string already stored.
  if (entry.unresolved.size > 0) {
    logPdfRun('pdf_run_retry', { jobId, runId, reason: 'unresolved_strings', asked: entry.asked.size, unresolved: entry.unresolved.size });
    throw new Error(`the run left ${entry.unresolved.size} string(s) without a translation (engine failure); the item is retried`);
  }
  if (output.length < 8 || output.subarray(0, 5).toString('latin1') !== '%PDF-') return failJob(deps, held, jobId, 'pdf_output_invalid');
  // A translator command that died before it recorded its call leaves no trace but its source text in the output.
  const verdict = judgePdfRun(entry, keptLines, deps.lowConfidenceShare);
  if (!verdict.result) {
    logPdfRun('pdf_run_retry', { jobId, runId, reason: 'no_string_asked', asked: 0, unresolved: 0 });
    throw new Error(`${verdict.reason}; the item is retried`);
  }

  const key = newStorageKey();
  try {
    await deps.resultStore.put(key, Readable.from([output]), { declaredSize: output.length });
  } catch (error) {
    await deps.resultStore.delete(key).catch(() => undefined);
    // A volume under its free-space floor is not cured by another delivery: the job ends with storage_full ("not enough
    // free space, tell the operator") instead of being retried into unit_dead.
    if (error instanceof StorageError && error.code === 'storage_full') {
      logPdfRun('pdf_run_failed', { jobId, runId, code: 'storage_full', seconds: Math.round((Date.now() - startedAt) / 1000), asked: entry.asked.size, kept: entry.retained.size, unresolved: entry.unresolved.size });
      return failJob(deps, held, jobId, 'storage_full');
    }
    throw error;
  }
  // As finalize: the object is deleted only when the transaction certainly rolled back or the fence refused us.
  let rolledBack = false;
  try {
    await deps.queue.fencedWrite(held, async (tx) => {
      try {
        // Text that stayed in the source language is surfaced, as on the Markdown path: the count, and which parts they
        // are (their source text, shown only to the job's owner through the status), both from one report of the verdict.
        // The total is stored beside the count it belongs to: the ledger knows no string that came from the memo or that
        // never reached the bridge. The status of the finished job reads it from here. The event carries counts only:
        // no document text goes into the events.
        const report = keptReport(verdict.kept, verdict.count - verdict.kept.length);
        const listed = JSON.stringify({ items: report.items, omitted: report.omitted });
        // The flagged strings the model never saw (the repair window, no free slot, a failed step) are counted with the
        // result, so the status can say how many of the kept parts were left as the engine wrote them, and why.
        const notSent = notSentReport(entry);
        const event = JSON.stringify({
          format: 'pdf', bytes: output.length, kept_source: report.count, parts_total: verdict.total, parts_answered: verdict.answered,
          flagged_not_sent: notSent.count, flagged_not_sent_reasons: notSent.reasons,
        });
        await tx.$executeRaw`UPDATE documents SET output_key = ${key.value}, kept_source = ${listed}::jsonb WHERE id = ${documentId}::uuid`;
        await tx.$executeRaw`UPDATE jobs SET low_confidence = ${verdict.lowConfidence}, low_confidence_count = ${report.count} WHERE id = ${jobId}::uuid`;
        await tx.$executeRaw`SELECT public.append_job_event(${jobId}::uuid, 'output_stored', ${event}::jsonb)`;
        await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'succeeded', NULL::text)`;
        await deps.queue.complete(tx, held);
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    }, { rows: 5 });
    logPdfRun('pdf_run_ended', { jobId, runId, seconds: Math.round((Date.now() - startedAt) / 1000), bytes: output.length, asked: entry.asked.size, kept: verdict.count, total: verdict.total, flagged_not_sent: entry.notSent.size });
  } catch (error) {
    if (rolledBack || (error as { code?: unknown }).code === 'stale_attempt') {
      await deps.resultStore.delete(key).catch(() => undefined);
    }
    throw error;
  }
}
