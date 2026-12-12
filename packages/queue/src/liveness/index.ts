import type { Deadlines } from '@document-translator/config';
import type { DbClient } from '@document-translator/db';
import { QueueError } from '../errors';
import type { HeldAttempt, QueueFencedTx } from '../types';

export type ItemReading = {
  itemId: string;
  kind: string;
  state: string;
  activeAttempt: number | null;
  live: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ItemRow = {
  id: string;
  name: string;
  state: string;
  retry_count: number;
  live: boolean;
};

// Check every field of the raw row
function isItemRow(value: unknown): value is ItemRow {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const row = value as Record<string, unknown>;
  return (
    typeof row['id'] === 'string' &&
    typeof row['name'] === 'string' &&
    typeof row['state'] === 'string' &&
    typeof row['retry_count'] === 'number' &&
    typeof row['live'] === 'boolean'
  );
}

export function createItemReader(options: {
  db: DbClient;
  deadlines?: Deadlines;
}): { read(itemId: string): Promise<ItemReading | null> } {
  const db = options.db;
  // Loaded lazily: only a reader without explicit deadlines needs the package.
  const deadlines =
    options.deadlines ??
    (require('@document-translator/config') as typeof import('@document-translator/config')).loadDeadlines(process.env);
  const expiryS = deadlines.base.QUEUE_EXPIRY_S;
  // Judge liveness more strictly than the queue's own expiry, so the supervision
  // tick has a window to observe the state 'active' with a holder that is not live.
  const superviseS = deadlines.base.QUEUE_SUPERVISION_INTERVAL_S;
  const liveS = Math.max(expiryS - superviseS, expiryS / 2);
  return {
    async read(itemId: string): Promise<ItemReading | null> {
      // Not a UUID: no such item, skip the query
      if (typeof itemId !== 'string' || !UUID_RE.test(itemId)) {
        return null;
      }
      const rows = await db.$queryRaw<unknown[]>`
        SELECT
          id::text AS id,
          name AS name,
          state::text AS state,
          retry_count AS retry_count,
          (
            state = 'active'
            AND heartbeat_on IS NOT NULL
            AND heartbeat_on > pgboss.job_now() - make_interval(secs => ${liveS}::double precision)
          ) AS live
        FROM pgboss.job
        WHERE id = ${itemId}::uuid
        LIMIT 1`;
      const row = rows[0];
      if (row === undefined) {
        return null;
      }
      if (!isItemRow(row)) {
        throw new Error('unexpected shape of the queue row');
      }
      return {
        itemId: row.id,
        kind: row.name,
        state: row.state,
        activeAttempt: row.state === 'active' ? row.retry_count : null,
        live: row.live,
      };
    },
  };
}

export interface Claims {
  touch(held: HeldAttempt): Promise<boolean>;
  release(tx: QueueFencedTx, held: HeldAttempt, delayS: number): Promise<void>;
  end(tx: QueueFencedTx, held: HeldAttempt): Promise<void>;
}

function staleAttempt(held: HeldAttempt): QueueError {
  return new QueueError(
    'stale_attempt',
    `attempt ${held.retryCount} of item ${held.itemId} is no longer held`,
    {
      heldRetryCount: held.retryCount,
      currentRetryCount: null,
      itemId: held.itemId,
    },
  );
}

export function createClaims(options: { db: DbClient }): Claims {
  const db = options.db;
  return {
    async touch(held: HeldAttempt): Promise<boolean> {
      const count = await db.$executeRaw`
        UPDATE pgboss.job
        SET heartbeat_on = pgboss.job_now()
        WHERE name = ${held.kind}
          AND id = ${held.itemId}::uuid
          AND state = 'active'
          AND retry_count = ${held.retryCount}::int`;
      return count === 1;
    },
    async release(tx: QueueFencedTx, held: HeldAttempt, delayS: number): Promise<void> {
      if (typeof delayS !== 'number' || !Number.isFinite(delayS) || delayS < 0) {
        throw new Error('release delay must be a finite number of seconds, 0 or more');
      }
      // retry_count stays, the next claim increments it
      const count = await tx.$executeRaw`
        UPDATE pgboss.job
        SET state = 'retry',
          start_after = pgboss.job_now() + make_interval(secs => ${delayS}::double precision),
          heartbeat_on = NULL
        WHERE name = ${held.kind}
          AND id = ${held.itemId}::uuid
          AND state = 'active'
          AND retry_count = ${held.retryCount}::int`;
      if (count !== 1) {
        throw staleAttempt(held);
      }
    },
    async end(tx: QueueFencedTx, held: HeldAttempt): Promise<void> {
      const count = await tx.$executeRaw`
        UPDATE pgboss.job
        SET state = 'failed',
          completed_on = pgboss.job_now(),
          heartbeat_on = NULL
        WHERE name = ${held.kind}
          AND id = ${held.itemId}::uuid
          AND state = 'active'
          AND retry_count = ${held.retryCount}::int`;
      if (count !== 1) {
        throw staleAttempt(held);
      }
    },
  };
}
