import { randomUUID } from 'node:crypto';
import { assertFenced } from '@document-translator/ledger';
import type { FencedTx, TxLike } from '@document-translator/ledger';
import { MemoError } from './errors';
import { evictEntry, peekEntry, readHit, releaseClaim, storeEntry, tryClaim } from './claims';
import { assertWellFormedRequest, memoKey, splitBoundary } from './key';
import type { MemoRequest } from './key';

export interface Holder {
  itemId: string;
  retryCount: number;
}

export interface LookupOptions {
  /** An aborted signal makes a waiting lookup reject with the signal's reason and write no claim. */
  signal?: AbortSignal;
}

export interface Claim {
  id: string;
  key: string;
}

/**
 * `waited` is true on a hit that was reached after the lookup waited on another caller's claim (or found the entry
 * written while it claimed); it is absent on a hit that was there at once. The two are told apart at the one place
 * that builds the result, so a caller can record that the answer came from a call it shared.
 */
export type LookupResult =
  | { status: 'hit'; text: string; waited?: true }
  | { status: 'claimed'; claim: Claim; text: string };

export interface Memo {
  lookupOrClaim(request: MemoRequest, holder: Holder, options?: LookupOptions): Promise<LookupResult>;
  store(tx: FencedTx, claim: Claim, text: string): Promise<{ text: string }>;
  release(claim: Claim): Promise<void>;
  /** The text an entry holds now (no hit counted), or null. */
  peek(key: string): Promise<string | null>;
  /**
   * Invalidation of a rejected candidate: compare-and-delete. The entry is removed only if it still holds exactly
   * `expectedText`; a replacement stored by another job under the same key stays. Returns whether it deleted.
   */
  evict(tx: FencedTx, key: string, expectedText: string): Promise<boolean>;
}

const MAX_RETRY_COUNT = 2 ** 31 - 1;

function invalid(message: string): MemoError {
  return new MemoError('invalid_request', message);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isPositiveInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const err = new Error('The operation was aborted');
  err.name = 'AbortError';
  return err;
}

function checkRequest(request: unknown, holder: unknown, options: unknown): AbortSignal | undefined {
  if (!isRecord(request) || !isRecord(holder)) throw invalid('request and holder must be objects');
  assertWellFormedRequest(request);
  const { itemId, retryCount } = holder;
  if (typeof itemId !== 'string' || itemId === '') throw invalid('holder.itemId must be a non-empty string');
  if (itemId.includes('\u0000')) throw invalid('holder.itemId must not contain a NUL character');
  if (!(itemId as unknown as { isWellFormed(): boolean }).isWellFormed()) {
    throw invalid('holder.itemId must be a well-formed string');
  }
  if (typeof retryCount !== 'number' || !Number.isInteger(retryCount) || retryCount < 0 || retryCount > MAX_RETRY_COUNT) {
    throw invalid('holder.retryCount must be an integer from 0 to 2147483647');
  }
  if (options === undefined) return undefined;
  if (!isRecord(options)) throw invalid('options must be an object');
  const { signal } = options;
  if (signal === undefined) return undefined;
  if (!isRecord(signal) || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function') {
    throw invalid('options.signal must be an AbortSignal');
  }
  return signal as unknown as AbortSignal;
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

  // The shared timer stays; only this waiter leaves it when its signal aborts.
  function wait(key: string, signal: AbortSignal | undefined): Promise<void> {
    if (signal === undefined) return tick(key);
    return new Promise<void>((resolve, reject) => {
      const onAbort = (): void => reject(abortReason(signal));
      signal.addEventListener('abort', onAbort, { once: true });
      void tick(key).then(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  }

  async function lookupOrClaim(request: MemoRequest, holder: Holder, options?: LookupOptions): Promise<LookupResult> {
    const signal = checkRequest(request, holder, options);
    const { lead, core, trail } = splitBoundary(request.text);
    if (core === '') return { status: 'hit', text: request.text };
    const key = memoKey(request);
    let waited = false;
    for (;;) {
      if (signal?.aborted) throw abortReason(signal);
      const stored = await readHit(db, key);
      if (stored !== null) return { status: 'hit', text: lead + stored + trail, ...(waited ? { waited: true as const } : {}) };
      if (signal?.aborted) throw abortReason(signal);
      const claimId = randomUUID();
      const won = await tryClaim(db, {
        key, claimId, itemId: holder.itemId, retryCount: holder.retryCount, leaseMs, lead, trail,
      });
      if (won && signal?.aborted) {
        // Aborted while the claim statement ran: give the claim back, the caller no longer wants it.
        await releaseClaim(db, key, claimId);
        throw abortReason(signal);
      }
      if (won) {
        // A holder may have stored its entry and dropped its claim between our read and our claim.
        const late = await readHit(db, key);
        if (late !== null) {
          await releaseClaim(db, key, claimId);
          return { status: 'hit', text: lead + late + trail, waited: true };
        }
        return { status: 'claimed', claim: { id: claimId, key }, text: core };
      }
      waited = true;
      await wait(key, signal);
    }
  }

  async function store(tx: FencedTx, claim: Claim, text: string): Promise<{ text: string }> {
    try {
      assertFenced(tx);
    } catch {
      // Whatever the check throws, an unproven fence is a refusal.
      throw new MemoError('not_fenced', 'store requires a fenced transaction');
    }
    checkClaim(claim);
    if (typeof text !== 'string') throw invalid('text must be a string');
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

  async function peek(key: string): Promise<string | null> {
    if (typeof key !== 'string' || key === '') throw invalid('key must be a non-empty string');
    return peekEntry(db, key);
  }

  async function evict(tx: FencedTx, key: string, expectedText: string): Promise<boolean> {
    try {
      assertFenced(tx);
    } catch {
      throw new MemoError('not_fenced', 'evict requires a fenced transaction');
    }
    if (typeof key !== 'string' || key === '') throw invalid('key must be a non-empty string');
    if (typeof expectedText !== 'string') throw invalid('expectedText must be a string');
    return evictEntry(tx, key, expectedText);
  }

  return { lookupOrClaim, store, release, peek, evict };
}
