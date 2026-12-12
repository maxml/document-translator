export const planLimitEnforcer = {
  id: 'admit-job',
  limit: 'translations_at_once',
  reader: 'limitsFor',
} as const;
import { limitsFor } from './limits';
import { limitRefusal } from './refusal';
import type { AccountLimits, Queryable } from './types';

export class IsolationNotSupportedError extends Error {
  readonly code = 'isolation_not_supported';
  constructor(readonly level: string) {
    super(
      `admitJob needs a READ COMMITTED transaction so that the count sees every committed admission; saw ${level}`,
    );
    this.name = 'IsolationNotSupportedError';
  }
}

// Admits a job under the account's concurrency limit inside the caller's open transaction.
export async function admitJob(tx: Queryable, accountId: string): Promise<AccountLimits> {
  const { rows: levels } = await tx.query(
    "SELECT current_setting('transaction_isolation') AS level",
  );
  if (levels[0]?.level !== 'read committed') {
    throw new IsolationNotSupportedError(String(levels[0]?.level));
  }
  await tx.query('SELECT public.lock_account_for_admission($1)', [accountId]);
  const limits = await limitsFor(tx, accountId);
  const { rows } = await tx.query(
    `SELECT count(*)::int AS n FROM jobs WHERE account_id = $1 AND state IN ('received', 'checking', 'queued', 'running')`,
    [accountId],
  );
  const inFlight = rows[0]?.n;
  if (typeof inFlight !== 'number') {
    throw new Error('Could not count the jobs in flight');
  }
  if (inFlight >= limits.maxTranslationsAtOnce) {
    throw limitRefusal('translations_at_once', limits);
  }
  return limits;
}
