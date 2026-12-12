import { randomUUID } from 'node:crypto';
import { readDocument } from '@document-translator/formats';
import { toRows } from '@document-translator/document-model';
import type { Document } from '@document-translator/document-model';
import { splitDocument } from '@document-translator/units';
import { storageKey } from '@document-translator/storage';
import type { HeldAttempt } from '@document-translator/queue';
import type { QueueFencedTx } from './types';
import { loadJob } from './data';
import { UNIT_STAGE } from './stages';
import type { TranslateDeps } from './types';

async function readAll(stream: AsyncIterable<Buffer | string>): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

/** Moves the job to `failed` with a catalogue code and finishes the item, in one fenced write. */
async function failJob(deps: TranslateDeps, held: HeldAttempt, jobId: string, code: string): Promise<void> {
  await deps.queue.fencedWrite(held, async (tx) => {
    await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'failed', ${code}::text)`;
    await deps.queue.complete(tx, held);
  }, { rows: 3 });
}

async function insertDocumentRow(tx: QueueFencedTx, jobId: string, document: Document, moveToRunning: boolean): Promise<void> {
  if (moveToRunning) await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'running', NULL::text)`;
  const meta = JSON.stringify(toRows(document).document.meta);
  await tx.$executeRaw`INSERT INTO documents (job_id, meta) VALUES (${jobId}::uuid, ${meta}::jsonb) ON CONFLICT (job_id) DO NOTHING`;
}

/**
 * A prepare item: parse the released file, split it, store the document, its blocks and its units, and enqueue one
 * unit item per unit. The work grows with the document, so it is written in batches of at most FENCED_TX_ROWS rows,
 * each one fenced write; a batch whose rows exist is skipped, so a delivery after a kill continues where the last
 * committed batch ended. The last batch marks the document complete and finishes the item in the same transaction.
 */
export async function handlePrepare(deps: TranslateDeps, held: HeldAttempt): Promise<void> {
  const jobId = String(held.data.jobId);
  const job = await loadJob(deps.db, jobId);
  if (job === null) throw new Error(`job ${jobId} does not exist`);
  const cap = deps.deadlines.base.FENCED_TX_ROWS;

  // The released file is parsed again on every delivery: the same bytes give the same document and the same units.
  const documentRow = (await deps.db.$queryRaw`SELECT id::text AS "id" FROM documents WHERE job_id = ${jobId}::uuid`) as Array<{ id: string }>;
  if (documentRow[0] === undefined) {
    if (job.sourceLanguage === null) return failJob(deps, held, jobId, 'source_language_required');
    try {
      await deps.engine.checkPair({ source: job.sourceLanguage, target: job.targetLanguage }, AbortSignal.timeout(30000));
    } catch (error) {
      // Only the engine's own verdict on the pair is a permanent refusal; an outage or a timeout is retried.
      if ((error as { code?: unknown }).code === 'unsupported_language_pair') return failJob(deps, held, jobId, 'unsupported_language_pair');
      throw error;
    }
  }
  const bytes = await readAll(await deps.store.get(storageKey(String(held.data.inputKey))));
  const document: Document = readDocument({ bytes, name: String(held.data.fileName ?? '') });
  if (documentRow[0] === undefined) {
    if (splitDocument(document).length === 0) return failJob(deps, held, jobId, 'empty_document');
    await deps.queue.fencedWrite(held, (tx) => insertDocumentRow(tx, jobId, document, job.state === 'queued'), { rows: 2 });
  }
  const documentId = (await deps.db.$queryRaw`SELECT id::text AS "id" FROM documents WHERE job_id = ${jobId}::uuid` as Array<{ id: string }>)[0]!.id;
  const { blocks } = toRows(document);

  // Blocks, in batches. A batch whose rows all exist is skipped.
  for (let from = 0; from < blocks.length; from += cap) {
    const chunk = blocks.slice(from, from + cap);
    const present = (await deps.db.$queryRaw`
      SELECT count(*)::int AS n FROM blocks WHERE document_id = ${documentId}::uuid AND position >= ${from} AND position < ${from + chunk.length}`) as Array<{ n: number }>;
    if ((present[0]?.n ?? 0) === chunk.length) continue;
    await deps.queue.fencedWrite(held, async (tx) => {
      for (const b of chunk) {
        await tx.$executeRaw`
          INSERT INTO blocks (document_id, position, block_key, kind, source_text, locator, timing, protected_spans, translations)
          VALUES (${documentId}::uuid, ${b.position}, ${b.blockKey}, ${b.kind}, ${b.sourceText}, ${JSON.stringify(b.locator)}::jsonb,
                  ${b.timing === null ? null : JSON.stringify(b.timing)}::jsonb, ${JSON.stringify(b.protectedSpans)}::jsonb, ${JSON.stringify(b.translations)}::jsonb)
          ON CONFLICT (document_id, position) DO NOTHING`;
      }
    }, { rows: chunk.length });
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
