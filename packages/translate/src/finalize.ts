import { Readable } from 'node:stream';
import { attachTranslation } from '@document-translator/document-model';
import { writeDocument } from '@document-translator/formats';
import { joinUnits, splitDocument } from '@document-translator/units';
import { newStorageKey } from '@document-translator/storage';
import type { HeldAttempt } from '@document-translator/queue';
import { loadDocument, loadJob, loadUnits } from './data';
import type { TranslateDeps } from './types';

/**
 * A finalize item: put the translated units back into the document, write the document back through its format,
 * store the output under a key that belongs to this attempt alone, and in one fenced write name that key on the
 * document, move the job to `succeeded` and finish the item. A handler that lost its item is refused by the fence,
 * so the key the job names and the bytes under it never change.
 */
export async function handleFinalize(deps: TranslateDeps, held: HeldAttempt): Promise<void> {
  const jobId = String(held.data.jobId);
  const job = await loadJob(deps.db, jobId);
  const stored = await loadDocument(deps.db, jobId);
  if (job === null || stored === null) throw new Error(`job ${jobId} has no document`);
  if (job.state === 'succeeded' || job.state === 'failed') {
    await deps.queue.fencedWrite(held, (tx) => deps.queue.complete(tx, held), { rows: 2 });
    return;
  }

  const rows = await loadUnits(deps.db, stored.documentId);
  const units = splitDocument(stored.document);
  const results = new Map<string, string>();
  units.forEach((unit, position) => {
    const text = rows[position]?.resultText;
    if (text === null || text === undefined) throw new Error(`unit ${position} of job ${jobId} has no result`);
    results.set(unit.id, text);
  });
  let document = stored.document;
  for (const [blockId, text] of joinUnits(units, results)) {
    document = attachTranslation(document, blockId, job.targetLanguage, text);
  }

  const kept = rows.filter((r) => r.flag === 'kept_source');
  const lowConfidence = rows.length > 0 && kept.length / rows.length > deps.lowConfidenceShare;
  const key = newStorageKey();
  try {
    const bytes = writeDocument(document, { language: job.targetLanguage });
    await deps.store.put(key, Readable.from([Buffer.from(bytes)]), { declaredSize: bytes.length });
  } catch {
    await deps.store.delete(key).catch(() => undefined);
    await deps.queue.fencedWrite(held, async (tx) => {
      await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'failed', 'translation_output_failed'::text)`;
      await deps.queue.complete(tx, held);
    }, { rows: 3 });
    return;
  }

  try {
    await deps.queue.fencedWrite(held, async (tx) => {
      const flagged = JSON.stringify({ kept_source: kept.length, positions: rows.flatMap((r) => (r.flag === 'kept_source' ? [r.position] : [])) });
      await tx.$executeRaw`UPDATE documents SET output_key = ${key.value} WHERE id = ${stored.documentId}::uuid`;
      await tx.$executeRaw`UPDATE jobs SET low_confidence = ${lowConfidence}, low_confidence_count = ${kept.length} WHERE id = ${jobId}::uuid`;
      await tx.$executeRaw`SELECT public.append_job_event(${jobId}::uuid, 'output_stored', ${flagged}::jsonb)`;
      await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'succeeded', NULL::text)`;
      await deps.queue.complete(tx, held);
    }, { rows: 6 });
  } catch (error) {
    // This attempt's own object is not named by the job: remove it. Other objects are never touched.
    await deps.store.delete(key).catch(() => undefined);
    throw error;
  }
}
