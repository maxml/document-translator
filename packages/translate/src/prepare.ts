import { randomUUID } from 'node:crypto';
import { splitDocument } from '@document-translator/units';
import type { HeldAttempt } from '@document-translator/queue';
import { loadDocument, loadJob } from './data';import { UNIT_STAGE } from './stages';
import type { TranslateDeps } from './types';

/** Moves the job to `failed` with a catalogue code and finishes the item, in one fenced write. */
async function failJob(deps: TranslateDeps, held: HeldAttempt, jobId: string, code: string): Promise<void> {
  await deps.queue.fencedWrite(held, async (tx) => {
    await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'failed', ${code}::text)`;
    await deps.queue.complete(tx, held);
  }, { rows: 3 });
}

/**
 * A prepare item: the intake committed the job (`queued`), its document and its blocks, and enqueued this item with
 * the job id alone. The persisted document is the source of truth; the upload file is not read. On the first delivery
 * the pair is checked against the engine and the job moves `queued -> running`; a delivery that finds the job already
 * `running` is a redelivery and skips both. Then the document is split into units and one unit item is enqueued per
 * unit. The work grows with the document, so it is written in batches of at most FENCED_TX_ROWS rows, each one fenced
 * write; a batch whose rows exist is skipped, so a delivery after a kill continues where the last committed batch
 * ended. The last batch marks the document complete and finishes the item in the same transaction.
 */
export async function handlePrepare(deps: TranslateDeps, held: HeldAttempt): Promise<void> {
  const jobId = String(held.data.jobId);
  const job = await loadJob(deps.db, jobId);
  if (job === null) throw new Error(`job ${jobId} does not exist`);
  const cap = deps.deadlines.base.FENCED_TX_ROWS;
  if (job.state !== 'queued' && job.state !== 'running') {
    // A job that is already finished (failed, cancelled, succeeded) has nothing left to prepare.
    await deps.queue.fencedWrite(held, (tx) => deps.queue.complete(tx, held), { rows: 2 });
    return;
  }
  const stored = await loadDocument(deps.db, jobId);
  if (stored === null) throw new Error(`job ${jobId} has no document`);
  const { document, documentId } = stored;

  if (job.state === 'queued') {
    if (job.sourceLanguage === null) return failJob(deps, held, jobId, 'source_language_required');
    try {
      await deps.engine.checkPair({ source: job.sourceLanguage, target: job.targetLanguage }, AbortSignal.timeout(30000));
    } catch (error) {
      // Only the engine's own verdict on the pair is a permanent refusal; an outage or a timeout is retried.
      if ((error as { code?: unknown }).code === 'unsupported_language_pair') return failJob(deps, held, jobId, 'unsupported_language_pair');
      throw error;
    }
    if (splitDocument(document).length === 0) return failJob(deps, held, jobId, 'empty_document');
    await deps.queue.fencedWrite(held, async (tx) => {
      await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'running', NULL::text)`;
    }, { rows: 2 });
  }

  // Units and their items, in batches. The last batch marks the document and finishes the item.
  const units = splitDocument(document);
  const size = Math.max(1, Math.floor((cap - 2) / 2));
  for (let from = 0; from < units.length; from += size) {
    const last = from + size >= units.length;
    const count = Math.min(size, units.length - from);
    if (!last) {
      const present = (await deps.db.$queryRaw`
        SELECT count(*)::int AS n FROM units WHERE document_id = ${documentId}::uuid AND position >= ${from} AND position < ${from + count}`) as Array<{ n: number }>;
      if ((present[0]?.n ?? 0) === count) continue;
    }
    await deps.queue.fencedWrite(held, async (tx) => {
      for (let position = from; position < from + count; position++) {
        await tx.$executeRaw`
          INSERT INTO units (id, document_id, position) VALUES (${randomUUID()}::uuid, ${documentId}::uuid, ${position})
          ON CONFLICT (document_id, position) DO NOTHING`;
      }
      const ids = (await tx.$queryRaw`
        SELECT id::text AS "id" FROM units WHERE document_id = ${documentId}::uuid AND position >= ${from} AND position < ${from + count} ORDER BY position`) as Array<{ id: string }>;
      for (const { id } of ids) {
        await deps.queue.enqueue(tx, { kind: 'unit', data: { jobId, unitId: id, stage: UNIT_STAGE } });
      }
      if (last) {
        await tx.$executeRaw`UPDATE documents SET units_complete = true WHERE id = ${documentId}::uuid`;
        await deps.queue.complete(tx, held);
      }
    }, { rows: count * 2 + (last ? 2 : 0) });
  }
}
