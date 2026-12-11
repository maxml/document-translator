import type { TxLike } from '@document-translator/ledger';
import { QueueError } from './errors';

// Prove tx is an open interactive READ COMMITTED transaction, before any write.
export async function requireReadCommittedTransaction(tx: TxLike): Promise<void> {
  // The root client has $transaction/$connect; a transaction client does not.
  const shape = tx as unknown as Record<string, unknown>;
  if (typeof shape['$transaction'] === 'function' || typeof shape['$connect'] === 'function') {
    throw new QueueError(
      'not_a_transaction',
      'enqueue needs an interactive transaction client, not the root client',
    );
  }
  // Shared xact lock: callers do not conflict; it is released when the transaction ends.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(7021, 1)::text AS locked`;
  // One statement, so level and lock come from the same connection and transaction.
  const result: unknown = await tx.$queryRaw`SELECT current_setting('transaction_isolation') AS level, EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND classid = 7021 AND objid = 1 AND objsubid = 2 AND pid = pg_backend_pid() AND granted) AS held`;
  const row: unknown = Array.isArray(result) ? result[0] : undefined;
  if (typeof row !== 'object' || row === null) {
    throw new Error('malformed transaction probe result');
  }
  const level: unknown = (row as Record<string, unknown>)['level'];
  const held: unknown = (row as Record<string, unknown>)['held'];
  if (typeof level !== 'string' || typeof held !== 'boolean') {
    throw new Error('malformed transaction probe result');
  }
  if (!held) {
    throw new QueueError(
      'not_a_transaction',
      'statements did not run in one transaction (autocommit or different connections)',
    );
  }
  if (level !== 'read committed') {
    throw new QueueError(
      'isolation_not_supported',
      'the queue needs a READ COMMITTED transaction so the singleton check sees every committed item',
    );
  }
}
