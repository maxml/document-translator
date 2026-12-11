import { isFenced } from '@document-translator/ledger/fencing';
import type { FencedTx } from '@document-translator/ledger';
import { QueueError } from './errors';
import type { Boss } from './boss';
import { enqueueItem } from './enqueue';
import type { EnqueueDeps } from './enqueue';
import type { CompleteResult, HeldAttempt } from './types';

export interface CompleteDeps extends EnqueueDeps {
  boss: Boss;
}

// First row of a raw result, or undefined unless it is an array starting with an object.
function firstRow(result: unknown): Record<string, unknown> | undefined {
  if (!Array.isArray(result)) return undefined;
  const row: unknown = result[0];
  if (typeof row !== 'object' || row === null) return undefined;
  return row as Record<string, unknown>;
}

// Current retry count of the job, or null if it cannot be read.
function readRetryCount(result: unknown): number | null {
  const value = firstRow(result)?.['retry_count'];
  return typeof value === 'number' ? value : null;
}

// Number of unfinished unit items; a malformed result is an error.
function readCount(result: unknown): number {
  const value = firstRow(result)?.['n'];
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error('malformed unfinished unit count result');
  }
  return value;
}

// Whether the document is marked units_complete; no row means not marked.
function readMarked(result: unknown): boolean {
  if (!Array.isArray(result)) {
    throw new Error('malformed units_complete result');
  }
  if (result.length === 0) return false;
  const value = firstRow(result)?.['units_complete'];
  if (typeof value !== 'boolean') {
    throw new Error('malformed units_complete result');
  }
  return value;
}

export async function completeItem(
  deps: CompleteDeps,
  fenced: FencedTx,
  held: HeldAttempt,
): Promise<CompleteResult> {
  // Refuse anything that is not a genuine fenced transaction.
  if (!isFenced(fenced)) {
    throw new QueueError('not_fenced', 'completeItem requires a fenced transaction');
  }

  // Exactly one affected row means we still hold the attempt.
  const affected = await deps.boss.complete(fenced, held.kind, held.itemId, held.retryCount);
  if (affected !== 1) {
    const current = await fenced.$queryRaw`SELECT retry_count FROM pgboss.job WHERE name = ${held.kind} AND id = ${held.itemId}::uuid`;
    const currentRetryCount = readRetryCount(current);
    throw new QueueError('stale_attempt', `attempt ${held.retryCount} of item ${held.itemId} is stale`, {
      heldRetryCount: held.retryCount,
      currentRetryCount,
      itemId: held.itemId,
    });
  }

  if (held.kind !== 'unit') {
    return { finalizeEnqueued: false };
  }

  const { jobId, unitId } = held.data;
  if (typeof jobId !== 'string' || typeof unitId !== 'string') {
    throw new Error('unit item without jobId or unitId');
  }

  await fenced.$executeRaw`UPDATE units SET state = 'done' WHERE id = ${unitId}::uuid`;

  // Lock the job row before counting; held until the transaction ends.
  await fenced.$queryRaw`SELECT id FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE`;

  // After the lock we see what the previous holder committed (READ COMMITTED).
  const countRows = await fenced.$queryRaw`SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'unit' AND data->>'jobId' = ${jobId} AND state IN ('created', 'retry', 'active')`;
  const unfinished = readCount(countRows);

  const markedRows = await fenced.$queryRaw`SELECT units_complete FROM documents WHERE job_id = ${jobId}::uuid`;
  const marked = readMarked(markedRows);

  if (unfinished === 0 && marked) {
    const r = await enqueueItem(deps, fenced, { kind: 'finalize', data: { jobId } });
    return { finalizeEnqueued: r.created };
  }
  return { finalizeEnqueued: false };
}
