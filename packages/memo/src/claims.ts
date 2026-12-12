import type { TxLike } from '@document-translator/ledger';
import { MemoError } from './errors';

export type RawDb = TxLike;

export async function readHit(db: RawDb, key: string): Promise<string | null> {
  const rows = (await db.$queryRaw`UPDATE translation_memo SET hit_count = hit_count + 1, last_hit_at = now() WHERE key = ${key}::text RETURNING text`) as Array<{ text: string }>;
  const row = rows[0];
  return row === undefined ? null : row.text;
}

export interface ClaimInput {
  key: string;
  claimId: string;
  itemId: string;
  retryCount: number;
  leaseMs: number;
  lead: string;
  trail: string;
}

export async function tryClaim(db: RawDb, input: ClaimInput): Promise<boolean> {
  // Lease and expiry both use the database clock so callers with skewed clocks agree.
  const rows = (await db.$queryRaw`
    INSERT INTO translation_memo_claim AS c (key, claim_id, item_id, retry_count, lease_expires_at, lead_ws, trail_ws)
    VALUES (${input.key}::text, ${input.claimId}::text, ${input.itemId}::text, ${input.retryCount}::int,
      now() + (${input.leaseMs}::double precision * interval '1 millisecond'), ${input.lead}::text, ${input.trail}::text)
    ON CONFLICT (key) DO UPDATE SET
      claim_id = EXCLUDED.claim_id, item_id = EXCLUDED.item_id, retry_count = EXCLUDED.retry_count,
      lease_expires_at = EXCLUDED.lease_expires_at, lead_ws = EXCLUDED.lead_ws, trail_ws = EXCLUDED.trail_ws
    WHERE c.lease_expires_at <= now()
      OR (c.item_id = EXCLUDED.item_id AND c.retry_count < EXCLUDED.retry_count)
    RETURNING claim_id`) as Array<{ claim_id: string }>;
  return rows.length > 0;
}

export async function releaseClaim(db: RawDb, key: string, claimId: string): Promise<void> {
  await db.$executeRaw`DELETE FROM translation_memo_claim WHERE key = ${key}::text AND claim_id = ${claimId}::text`;
}

export async function storeEntry(
  tx: RawDb,
  claim: { id: string; key: string },
  text: string,
): Promise<{ lead: string; trail: string }> {
  // Deleting the claim first makes it the fence: a lost claim aborts before anything is written.
  const rows = (await tx.$queryRaw`DELETE FROM translation_memo_claim WHERE key = ${claim.key}::text AND claim_id = ${claim.id}::text RETURNING lead_ws, trail_ws`) as Array<{ lead_ws: string; trail_ws: string }>;
  const row = rows[0];
  if (row === undefined) {
    throw new MemoError('claim_lost', 'the claim was released or taken over before the entry was stored');
  }
  await tx.$executeRaw`INSERT INTO translation_memo (key, text, hit_count, last_hit_at) VALUES (${claim.key}::text, ${text}::text, 0, now()) ON CONFLICT (key) DO UPDATE SET text = EXCLUDED.text, last_hit_at = now()`;
  return { lead: row.lead_ws, trail: row.trail_ws };
}

/** The text an entry holds now, without counting a hit; null when there is no entry. */
export async function peekEntry(db: RawDb, key: string): Promise<string | null> {
  const rows = (await db.$queryRaw`SELECT text FROM translation_memo WHERE key = ${key}::text`) as Array<{ text: string }>;
  return rows[0]?.text ?? null;
}

/**
 * Compare-and-delete: the entry goes only while it still holds exactly the expected text. A newer answer stored under
 * the same key by another job is a different generation and stays. One statement, so the comparison and the delete
 * cannot be separated by a concurrent writer.
 */
export async function evictEntry(tx: RawDb, key: string, expectedText: string): Promise<boolean> {
  const rows = (await tx.$queryRaw`DELETE FROM translation_memo WHERE key = ${key}::text AND text = ${expectedText}::text RETURNING key`) as Array<{ key: string }>;
  return rows.length > 0;
}
