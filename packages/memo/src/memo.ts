import { randomUUID } from 'node:crypto';
import { reserve } from '@document-translator/ledger';
import type { FencedTx, TxLike } from '@document-translator/ledger';
import { MemoError } from './errors';
import { readHit, releaseClaim, storeEntry, tryClaim } from './claims';
import { memoKey, splitBoundary } from './key';
import type { MemoRequest } from './key';

export interface Holder {
  itemId: string;
  retryCount: number;
}

export interface Claim {
  id: string;
  key: string;
}

export type LookupResult =
  | { status: 'hit'; text: string }
  | { status: 'claimed'; claim: Claim; text: string };

export interface Memo {
  lookupOrClaim(request: MemoRequest, holder: Holder): Promise<LookupResult>;
  store(tx: FencedTx, claim: Claim, text: string): Promise<{ text: string }>;
  release(claim: Claim): Promise<void>;
}

const REQUEST_FIELDS = [
  'engineId', 'imageDigest', 'modelVersion', 'source', 'target', 'format', 'glossary', 'text',
] as const;

function invalid(message: string): MemoError {
  return new MemoError('invalid_request', message);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
}

function checkRequest(request: unknown, holder: unknown): void {
  if (!isRecord(request) || !isRecord(holder)) throw invalid('request and holder must be objects');
  for (const field of REQUEST_FIELDS) {
    if (typeof request[field] !== 'string') throw invalid(`request.${field} must be a string`);
  }
  const { itemId, retryCount } = holder;
  if (typeof itemId !== 'string' || itemId === '') throw invalid('holder.itemId must be a non-empty string');
  if (typeof retryCount !== 'number' || !Number.isSafeInteger(retryCount) || retryCount < 0) {
    throw invalid('holder.retryCount must be a non-negative safe integer');
  }
}

function checkClaim(claim: unknown): void {
  if (!isRecord(claim) || typeof claim.id !== 'string' || typeof claim.key !== 'string') {
    throw invalid('claim must have a string id and key');
  }
}

export function createMemo(options: { db: TxLike; leaseMs: number; pollIntervalMs: number }): Memo {
  if (typeof options !== 'object' || options === null) throw new MemoError('invalid_config', 'options must be an object');
  const { db, leaseMs, pollIntervalMs } = options;
  if (typeof db !== 'object' || db === null) throw new MemoError('invalid_config', 'db must be an object');
  if (!isPositiveInt(leaseMs)) throw new MemoError('invalid_config', 'leaseMs must be a positive safe integer');
  if (!isPositiveInt(pollIntervalMs)) {
    throw new MemoError('invalid_config', 'pollIntervalMs must be a positive safe integer');
  }

  const ticks = new Map<string, Promise<void>>();

  function tick(key: string): Promise<void> {
    const pending = ticks.get(key);
    if (pending) return pending;
    const timer = new Promise<void>((resolve) => {
      setTimeout(() => {
        ticks.delete(key);
        resolve();
      }, pollIntervalMs);
    });
    ticks.set(key, timer);
    return timer;
  }

  async function lookupOrClaim(request: MemoRequest, holder: Holder): Promise<LookupResult> {
    checkRequest(request, holder);
    const { lead, core, trail } = splitBoundary(request.text);
    if (core === '') return { status: 'hit', text: request.text };
    const key = memoKey(request);
    for (;;) {
      const stored = await readHit(db, key);
      if (stored !== null) return { status: 'hit', text: lead + stored + trail };
      const claimId = randomUUID();
      const won = await tryClaim(db, {
        key, claimId, itemId: holder.itemId, retryCount: holder.retryCount, leaseMs, lead, trail,
      });
      if (won) {
        // A holder may have stored its entry and dropped its claim between our read and our claim.
        const late = await readHit(db, key);
        if (late !== null) {
          await releaseClaim(db, key, claimId);
          return { status: 'hit', text: lead + late + trail };
        }
        return { status: 'claimed', claim: { id: claimId, key }, text: core };
      }
      await tick(key);
    }
  }

  async function store(tx: FencedTx, claim: Claim, text: string): Promise<{ text: string }> {
    checkClaim(claim);
    if (typeof text !== 'string') throw invalid('text must be a string');
    try {
      await reserve(tx, { jobId: '', subjectId: '', stage: '', estimatedCostMicros: 0, capMicros: 0 });
    } catch (err) {
      // The ledger does not export its fence check; reserve rejects an unfenced tx before any other work.
      if (isRecord(err) && err.code === 'not_fenced') {
        throw new MemoError('not_fenced', 'store requires a fenced transaction');
      }
    }
    const rows = (await tx.$queryRaw`SELECT current_setting('transaction_isolation') AS level`) as ReadonlyArray<{ level?: unknown }>;
    if (rows[0]?.level !== 'read committed') {
      throw new MemoError('isolation_not_supported', 'store requires READ COMMITTED isolation');
    }
    const { lead, trail } = await storeEntry(tx, claim, text);
    return { text: lead + text + trail };
  }

  async function release(claim: Claim): Promise<void> {
    checkClaim(claim);
    await releaseClaim(db, claim.key, claim.id);
  }

  return { lookupOrClaim, store, release };
}
