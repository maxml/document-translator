import { Readable } from 'node:stream';
import { acceptTranslation, attachAccepted, judgeUnchanged } from '@document-translator/accepted-translation';
import { FormatError, writeDocument } from '@document-translator/formats';
import { memoKey } from '@document-translator/memo';
import { joinUnits, splitDocument } from '@document-translator/units';
import { StorageError, newStorageKey } from '@document-translator/storage';
import type { HeldAttempt } from '@document-translator/queue';
import { loadDocument, loadJob, loadUnits } from './data';
import { formatLogLine } from './log-line';
import { memoRequestOf } from './request';
import type { TranslateDeps } from './types';

/** One block that kept its source text, with the reason; this is what the status reader gets in the stored-output event. */
interface FlaggedBlock {
  block: string;
  units: number[];
  reason: string;
}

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
  // A block is attached only as an AcceptedTranslation; a block whose joined text fails the check keeps its source.
  // A block with a unit that kept its source keeps its source too. Each such block is recorded once, with its reason.
  const flaggedBlocks = new Map<string, string>();
  units.forEach((unit, position) => { if (rows[position]?.flag === 'kept_source') flaggedBlocks.set(unit.blockId, 'unit_kept_source'); });
  const sourceLanguage = document.meta.sourceLanguage ?? job.sourceLanguage ?? undefined;
  for (const [blockId, text] of joinUnits(units, results)) {
    const block = document.block(blockId);
    if (block === undefined || flaggedBlocks.has(blockId)) continue;
    const verdict = acceptTranslation({ block, language: job.targetLanguage, ...(sourceLanguage ? { sourceLanguage } : {}), text });
    if (verdict.ok) document = attachAccepted(document, verdict.value);
    else flaggedBlocks.set(blockId, verdict.reason);
  }
  // The check above accepts a short unchanged answer, because one may be a name. Here the whole document is judged: when
  // it came back largely in its source language, every block that did is flagged, and its answers leave the memo below.
  const pieces = [...joinUnits(units, results)].map(([blockId, text]) => {
    const source = document.block(blockId)?.text ?? '';
    return { blockId, source, result: flaggedBlocks.has(blockId) ? source : text };
  });
  const whole = judgeUnchanged(pieces);
  if (whole.largelyUnchanged) {
    for (const position of whole.unchanged) {
      const { blockId } = pieces[position]!;
      if (!flaggedBlocks.has(blockId)) flaggedBlocks.set(blockId, 'document_unchanged');
    }
  }

  // The answers of a rejected block passed their own unit check and went into the memo; they must not stay reusable
  // as accepted results. They are dropped before the job is marked, in fenced batches; repeating is harmless.
  const cap = deps.deadlines.base.FENCED_TX_ROWS;
  const languages = { source: job.sourceLanguage ?? '', target: job.targetLanguage };
  // Every block that ends up kept-source or flagged, whatever the reason, gives up the entries its units produced itself:
  // a unit of it may have been memoized while a sibling kept source. The delete is a compare-and-delete: the entry
  // goes only while it still holds the candidate this job rejected (its text assembles to this unit's stored result),
  // so a newer accepted answer another job stored under the same key is never removed, on a first run or a redelivery.
  const evictions: Array<{ key: string; text: string }> = [];
  for (const [position, unit] of units.entries()) {
    const row = rows[position];
    // Only what this job produced from the engine: a `memo` or `shared_call` unit consumed an entry that was produced
    // and accepted elsewhere, and this job's rejection of its own block says nothing about that entry.
    if (!flaggedBlocks.has(unit.blockId) || !unit.needsEngine || row?.textSource !== 'engine' || row.resultText == null) continue;
    const key = memoKey(memoRequestOf(deps, unit, languages));
    const text = await deps.memo.peek(key);
    if (text === null) continue;
    let assembled: string | null = null;
    try { assembled = unit.assemble(text); } catch { assembled = null; }
    if (assembled === row.resultText) evictions.push({ key, text });
  }
  for (let from = 0; from < evictions.length; from += cap) {
    const chunk = evictions.slice(from, from + cap);
    await deps.queue.fencedWrite(held, async (tx) => {
      for (const e of chunk) await deps.memo.evict(tx, e.key, e.text);
    }, { rows: chunk.length });
  }

  const flaggedList: FlaggedBlock[] = [...flaggedBlocks].map(([block, reason]) => ({
    block, reason, units: units.flatMap((u, position) => (u.blockId === block ? [position] : [])),
  }));
  const keptPositions = flaggedList.flatMap((f) => f.units);
  const flaggedCount = flaggedBlocks.size;
  // The share is of translatable blocks, not of units: cutting a block into more units must not change it.
  const blocksTotal = new Set(units.map((u) => u.blockId)).size;
  const lowConfidence = whole.largelyUnchanged || (blocksTotal > 0 && flaggedCount / blocksTotal > deps.lowConfidenceShare);
  const key = newStorageKey();
  try {
    // The format layer refuses before anything is stored (for instance when the final text changed code or a link
    // target), so a refusal leaves no output at all and is a permanent failure that keeps the format layer's code.
    const bytes = writeDocument(document, { language: job.targetLanguage });
    await deps.resultStore.put(key, Readable.from([Buffer.from(bytes)]), { declaredSize: bytes.length });
  } catch (error) {
    // A volume under its free-space floor is the service's condition, not the document's: the job ends with the
    // storage_full code ("not enough free space, tell the operator"), not with a failure that blames the document.
    const code = error instanceof FormatError
      ? error.code
      : error instanceof StorageError && error.code === 'storage_full' ? 'storage_full' : 'translation_output_failed';
    // The operator's log gets the same line shape as every worker event: level error, the code as err.code, the job id
    // and the errno of the cause (a code, never free error text). The job row keeps only the code.
    if (!(error instanceof FormatError)) {
      const causeCode = (error instanceof Error && typeof (error.cause as { code?: unknown } | undefined)?.code === 'string')
        ? (error.cause as { code: string }).code
        : undefined;
      process.stderr.write(formatLogLine({ event: 'result_store_failed', jobId, code, ...(causeCode === undefined ? {} : { cause_code: causeCode }) }, new Date()));
    }
    await deps.resultStore.delete(key).catch(() => undefined);
    await deps.queue.fencedWrite(held, async (tx) => {
      await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'failed', ${code}::text)`;
      await deps.queue.complete(tx, held);
    }, { rows: 3 });
    return;
  }

  // The object is deleted only when the transaction certainly rolled back: our own write threw inside it, or the
  // fence refused the attempt before anything was written. Any other rejection (a dropped connection while COMMIT was
  // in flight) leaves the outcome unknown, and the committed row may already name this key, so the object stays.
  let rolledBack = false;
  try {
    await deps.queue.fencedWrite(held, async (tx) => {
      try {
        const flagged = JSON.stringify({ kept_source: keptPositions.length, flagged_blocks: flaggedCount, positions: keptPositions, flagged: flaggedList });
        await tx.$executeRaw`UPDATE documents SET output_key = ${key.value} WHERE id = ${stored.documentId}::uuid`;
        await tx.$executeRaw`UPDATE jobs SET low_confidence = ${lowConfidence}, low_confidence_count = ${flaggedCount} WHERE id = ${jobId}::uuid`;
        await tx.$executeRaw`SELECT public.append_job_event(${jobId}::uuid, 'output_stored', ${flagged}::jsonb)`;
        await tx.$executeRaw`SELECT public.transition_job(${jobId}::uuid, 'succeeded', NULL::text)`;
        await deps.queue.complete(tx, held);
      } catch (error) {
        rolledBack = true;
        throw error;
      }
    }, { rows: 6 });
  } catch (error) {
    if (rolledBack || (error as { code?: unknown }).code === 'stale_attempt') {
      await deps.resultStore.delete(key).catch(() => undefined);
    }
    throw error;
  }
}
