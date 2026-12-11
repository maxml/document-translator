import { transientDatabaseError } from '@document-translator/db';
import type { DbClient } from '@document-translator/db';
import type { Deadlines } from '@document-translator/config';
import { markFenced } from '@document-translator/ledger/fencing';
import type { TxLike } from '@document-translator/ledger';
import { QueueError } from './errors';
import { requireReadCommittedTransaction } from './tx-guard';
import type { HeldAttempt, QueueFencedTx, Tx } from './types';

export interface FenceDeps {
  db: DbClient;
  deadlines: Deadlines;
}

interface LockRow {
  state: string;
  retry_count: number;
}

function readLockRow(raw: unknown): LockRow | null {
  if (!Array.isArray(raw)) {
    throw new Error('unexpected shape of the queue row');
  }
  if (raw.length === 0) {
    return null;
  }
  const candidate = raw[0];
  if (candidate === null || typeof candidate !== 'object') {
    throw new Error('unexpected shape of the queue row');
  }
  const row = candidate as Record<string, unknown>;
  if (typeof row.state !== 'string' || typeof row.retry_count !== 'number') {
    throw new Error('unexpected shape of the queue row');
  }
  return { state: row.state, retry_count: row.retry_count };
}

export async function fencedWrite<T>(
  deps: FenceDeps,
  held: HeldAttempt,
  fn: (tx: QueueFencedTx) => Promise<T>,
  options: { rows: number },
): Promise<T> {
  if (!Number.isInteger(options.rows) || options.rows < 0) {
    throw new QueueError('invalid_rows', 'Fenced write rows must be a non-negative integer');
  }
  if (options.rows > deps.deadlines.base.FENCED_TX_ROWS) {
    throw new QueueError('fenced_batch_too_large', 'Fenced write exceeds the row limit');
  }

  try {
    return await deps.db.$transaction(
      async (tx: Tx) => {
        await requireReadCommittedTransaction(tx as unknown as TxLike);
        const raw = await tx.$queryRaw<unknown>`SELECT state, retry_count FROM pgboss.job WHERE name = ${held.kind} AND id = ${held.itemId}::uuid FOR UPDATE`;
        const row = readLockRow(raw);
        if (!row || row.state !== 'active' || row.retry_count !== held.retryCount) {
          const currentRetryCount = row ? row.retry_count : null;
          throw new QueueError(
            'stale_attempt',
            `Queue item ${held.itemId} is stale: held retry count ${held.retryCount}, current retry count ${currentRetryCount}`,
            {
              heldRetryCount: held.retryCount,
              currentRetryCount,
              itemId: held.itemId,
            },
          );
        }
        return fn(markFenced(tx) as QueueFencedTx);
      },
      {
        timeout: deps.deadlines.fencedTransactionTimeoutS * 1000,
        maxWait: deps.deadlines.base.FENCED_TX_CONNECTION_WAIT_S * 1000,
        isolationLevel: 'ReadCommitted',
      },
    );
  } catch (error) {
    if (error instanceof QueueError) {
      throw error;
    }
    const name = transientDatabaseError(error);
    if (name !== undefined) {
      throw new QueueError(name, `Fenced write failed: ${name}`, { cause: error });
    }
    throw error;
  }
}
