import { QueueError } from '@document-translator/queue';
import type { HeldAttempt, Queue } from '@document-translator/queue';
import type { Claims } from '@document-translator/queue/liveness';
import { DOCUMENT_BREAKS_ENGINE, ENGINE_LOSS_MAX, outagesOf, outageWaitS } from './outage';
import type { Outage } from './outage';

type Fenced = Parameters<Parameters<Queue['fencedWrite']>[1]>[0];

export interface Caps {
  unitFailureMax: number;
  itemDeliveryCap: number;
}

export type FailureReason = 'handler_failed' | 'handler_deadline_exceeded';

export interface Outcome {
  count: number;
  dead: boolean;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asUuid(value: unknown): string | undefined {
  return typeof value === 'string' && UUID_PATTERN.test(value) ? value : undefined;
}

function isTerminalJob(state: string | undefined): boolean {
  return state === 'succeeded' || state === 'failed' || state === 'cancelled';
}

async function markDead(
  tx: Fenced,
  claims: Claims,
  held: HeldAttempt,
  reason: string,
  jobErrorCode = 'unit_dead',
): Promise<void> {
  const data = held.data as Record<string, unknown> | null | undefined;
  const jobId = asUuid(data?.jobId);
  const unitId = asUuid(data?.unitId);
  let jobExists = false;
  let jobState: string | undefined;

  if (jobId !== undefined) {
    const jobRows = await tx.$queryRaw`
      SELECT state FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE
    `;
    if (jobRows[0] !== undefined) {
      jobExists = true;
      jobState = jobRows[0].state;
    }
  }

  if (unitId !== undefined) {
    await tx.$executeRaw`
      UPDATE units
      SET state = 'dead', dead_reason = ${reason}
      WHERE id = ${unitId}::uuid AND state <> 'done'
    `;
  }

  await claims.end(tx, held);

  if (jobExists && !isTerminalJob(jobState)) {
    await tx.$executeRaw`
      SELECT public.transition_job(${jobId}::uuid, 'failed', ${jobErrorCode}::text)
    `;
  }
}

export async function countDelivery(
  queue: Queue,
  claims: Claims,
  held: HeldAttempt,
  caps: Caps,
): Promise<Outcome> {
  return queue.fencedWrite(held, async (tx) => {
    const data = held.data as Record<string, unknown> | null | undefined;
    const unitId = asUuid(data?.unitId);
    let n: number;

    if (held.kind === 'unit' && unitId !== undefined) {
      const rows = await tx.$queryRaw`
        UPDATE units
        SET delivery_count = delivery_count + 1
        WHERE id = ${unitId}::uuid
        RETURNING delivery_count
      `;
      const count = rows[0]?.delivery_count;
      if (typeof count !== 'number') {
        throw new Error('unexpected shape of the unit row');
      }
      n = count;
    } else {
      n = held.retryCount + 1;
    }

    // A delivery that ended in an engine outage is bounded by the job deadline, not by the cap. A delivery that was
    // killed recorded no outage, so it still counts.
    n -= outagesOf(held).count;
    if (n > caps.itemDeliveryCap) {
      await markDead(tx, claims, held, 'delivery_limit');
      return { count: n, dead: true };
    }
    return { count: n, dead: false };
  }, { rows: 4 });
}

/**
 * An attempt that ended because an engine was away: noted on the item itself and given back with a wait, in one
 * transaction. No failure is counted. The job reaper reads the note when the job reaches its deadline. An attempt on
 * which the engine was lost at work is counted on its own, and the document is taken for the cause at the maximum.
 */
export async function recordOutage(
  queue: Queue,
  claims: Claims,
  held: HeldAttempt,
  outage: Outage,
  baseWaitS: number,
): Promise<{ count: number; losses: number; waitS: number; dead: boolean }> {
  const before = outagesOf(held);
  const count = before.count + 1;
  const losses = before.losses + (outage.lost ? 1 : 0);
  const waitS = outageWaitS(count, baseWaitS);
  const dead = outage.lost && losses >= ENGINE_LOSS_MAX;
  const note = JSON.stringify({ code: outage.code, count, losses, attempt: held.retryCount });
  await queue.fencedWrite(held, async (tx) => {
    if (dead) {
      await markDead(tx, claims, held, DOCUMENT_BREAKS_ENGINE, DOCUMENT_BREAKS_ENGINE);
      return;
    }
    await tx.$executeRaw`
      UPDATE pgboss.job
      SET data = jsonb_set(data, '{runtimeOutage}', ${note}::jsonb)
      WHERE name = ${held.kind}
        AND id = ${held.itemId}::uuid
        AND state = 'active'
        AND retry_count = ${held.retryCount}::int
    `;
    await claims.release(tx, held, waitS);
  }, { rows: 4 });
  return { count, losses, waitS, dead };
}

export async function recordFailure(
  queue: Queue,
  claims: Claims,
  held: HeldAttempt,
  reason: FailureReason,
  caps: Caps,
): Promise<Outcome> {
  return queue.fencedWrite(held, async (tx) => {
    const data = held.data as Record<string, unknown> | null | undefined;
    const jobId = asUuid(data?.jobId);
    const unitId = asUuid(data?.unitId);
    let jobExists = false;
    let jobState: string | undefined;

    if (jobId !== undefined) {
      const jobRows = await tx.$queryRaw`
        SELECT state FROM jobs WHERE id = ${jobId}::uuid FOR UPDATE
      `;
      if (jobRows[0] !== undefined) {
        jobExists = true;
        jobState = jobRows[0].state;
      }
    }

    let n: number;
    if (held.kind === 'unit' && unitId !== undefined) {
      const unitRows = await tx.$queryRaw`
        UPDATE units
        SET failure_count = failure_count + 1
        WHERE id = ${unitId}::uuid
        RETURNING failure_count
      `;
      const failureCount = unitRows[0]?.failure_count;
      if (typeof failureCount !== 'number') {
        throw new Error('unexpected shape of the unit row');
      }
      n = failureCount;
    } else if (jobExists) {
      const countRows = await tx.$queryRaw`
        SELECT count(*)::int AS n
        FROM job_events
        WHERE job_id = ${jobId}::uuid
          AND kind = 'item_failure'
          AND payload->>'itemId' = ${held.itemId}
      `;
      const previous = countRows[0]?.n;
      if (typeof previous !== 'number') {
        throw new Error('unexpected shape of the job event count');
      }
      n = previous + 1;
    } else {
      // No unit row and no job row to keep the count: the runtime keeps it on the item itself, one
      // step per failure the handler reported. The queue library's retry count counts deliveries
      // (kills, expiries, releases) and never enters a failure count.
      const itemRows = await tx.$queryRaw`
        UPDATE pgboss.job
        SET data = jsonb_set(
          data,
          '{runtimeFailureCount}',
          to_jsonb(coalesce((data->>'runtimeFailureCount')::int, 0) + 1)
        )
        WHERE name = ${held.kind}
          AND id = ${held.itemId}::uuid
          AND state = 'active'
          AND retry_count = ${held.retryCount}::int
        RETURNING (data->>'runtimeFailureCount')::int AS failure_count
      `;
      const itemCount = itemRows[0]?.failure_count;
      if (typeof itemCount !== 'number') {
        throw new QueueError(
          'stale_attempt',
          `attempt ${held.retryCount} of item ${held.itemId} is no longer held`,
          { heldRetryCount: held.retryCount, currentRetryCount: null, itemId: held.itemId },
        );
      }
      n = itemCount;
    }

    if (jobExists && !isTerminalJob(jobState)) {
      const payload = {
        itemId: held.itemId,
        kind: held.kind,
        unitId: unitId ?? null,
        reason,
        failureCount: n,
      };
      await tx.$executeRaw`
        SELECT public.append_job_event(
          ${jobId}::uuid,
          'item_failure',
          ${JSON.stringify(payload)}::jsonb
        )
      `;
    }

    if (n >= caps.unitFailureMax) {
      await markDead(tx, claims, held, reason);
      return { count: n, dead: true };
    }
    return { count: n, dead: false };
  }, { rows: 4 });
}
