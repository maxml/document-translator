import type { DbClient } from './client';

const STATUS_TX_TIMEOUT_MS = 10_000;
const STATUS_TX_MAX_WAIT_MS = 4_000;

export interface UnitStatusGroup {
  state: string;
  count: number;
  failureCount: number;
  deliveryCount: number;
  deadReasons: string[];
  textSources: string[];
}

export interface JobStatus {
  state: string;
  errorCode: string | null;
  improvedBlocks: number;
  lowConfidence: boolean;
  lowConfidenceCount: number;
  units: UnitStatusGroup[];
  lastEvent: { seq: number; kind: string; state: string | null } | null;
}

interface Row {
  state: string;
  count: number;
  failure_count: number;
  delivery_count: number;
  dead_reasons: string[];
  text_sources: string[];
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string');
}

function checkRow(value: unknown): Row {
  if (typeof value !== 'object' || value === null) {
    throw new Error('unexpected status row');
  }
  const row = value as Record<string, unknown>;
  const { state, count, failure_count, delivery_count, dead_reasons, text_sources } = row;
  if (
    typeof state !== 'string' ||
    (typeof count !== 'number' && typeof count !== 'bigint') ||
    (typeof failure_count !== 'number' && typeof failure_count !== 'bigint') ||
    (typeof delivery_count !== 'number' && typeof delivery_count !== 'bigint') ||
    !isStringArray(dead_reasons) ||
    !isStringArray(text_sources)
  ) {
    throw new Error('unexpected status row');
  }
  return {
    state,
    count: Number(count),
    failure_count: Number(failure_count),
    delivery_count: Number(delivery_count),
    dead_reasons,
    text_sources,
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: unknown): boolean {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export async function getJobStatus(
  client: DbClient,
  accountId: string,
  jobId: string,
): Promise<JobStatus | null> {
  if (!isUuid(accountId) || !isUuid(jobId)) return null;
  return client.$transaction(
    async (tx) => {
      const job = await tx.job.findFirst({
        where: { id: jobId, accountId },
        select: { state: true, errorCode: true, improvedBlocks: true, lowConfidence: true, lowConfidenceCount: true },
      });
      if (job === null) return null;

      const rows = await tx.$queryRaw<Row[]>`
        SELECT u.state AS state,
               count(*)::int AS count,
               coalesce(sum(u.failure_count), 0)::int AS failure_count,
               coalesce(sum(u.delivery_count), 0)::int AS delivery_count,
               coalesce(array_agg(DISTINCT u.dead_reason ORDER BY u.dead_reason) FILTER (WHERE u.dead_reason IS NOT NULL), ARRAY[]::text[]) AS dead_reasons,
               coalesce(array_agg(DISTINCT u.text_source ORDER BY u.text_source) FILTER (WHERE u.text_source IS NOT NULL), ARRAY[]::text[]) AS text_sources
          FROM units u JOIN documents d ON d.id = u.document_id
         WHERE d.job_id = ${jobId}::uuid
         GROUP BY u.state ORDER BY u.state
      `;
      const units = rows.map((value) => {
        const row = checkRow(value);
        return {
          state: row.state,
          count: row.count,
          failureCount: row.failure_count,
          deliveryCount: row.delivery_count,
          deadReasons: row.dead_reasons,
          textSources: row.text_sources,
        };
      });

      const event = await tx.jobEvent.findFirst({
        where: { jobId },
        orderBy: { seq: 'desc' },
        select: { seq: true, kind: true, state: true },
      });
      const lastEvent =
        event === null
          ? null
          : { seq: event.seq, kind: event.kind, state: event.state };

      return {
        state: job.state,
        errorCode: job.errorCode,
        improvedBlocks: job.improvedBlocks,
        lowConfidence: job.lowConfidence,
        lowConfidenceCount: job.lowConfidenceCount,
        units,
        lastEvent,
      };
    },
    { isolationLevel: 'RepeatableRead', timeout: STATUS_TX_TIMEOUT_MS, maxWait: STATUS_TX_MAX_WAIT_MS },
  );
}
