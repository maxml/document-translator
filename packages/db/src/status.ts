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
  /**
   * The strings a PDF job kept in the source language, with their source text (the owner's own document text), as the
   * run stored them with its output; `omitted` counts the kept parts not listed (past the list's cap, or with no text to show). Null for a job that has no
   * such list (a Markdown job, or a PDF job whose output is not stored yet).
   */
  keptStrings: KeptStrings | null;
  /**
   * The flagged strings of a PDF job that never reached the model, and why (`reasons` by name, adding up to `count`),
   * as the run stored them with its output. These strings keep what the engine wrote (or the source text, or the sentence
   * path's answer). Null for a job without that count (a Markdown job, a PDF job whose output is not stored yet, or one
   * stored before the count existed).
   */
  flaggedNotSent: FlaggedNotSent | null;
  units: UnitStatusGroup[];
  /**
   * Strings the translator of the job was asked for, and how many have an answer (a translation or the source text kept
   * on purpose), counted from the ledger by distinct string. A PDF job has no units: this is its progress. The total is
   * only what the engine has asked so far, so it is not a denominator until the job has ended. A finished PDF job has
   * stored its own total with the result, in the same parts as `lowConfidenceCount`: that one is reported, because the
   * ledger knows no string that the memo answered or that never reached the translator.
   */
  strings: { asked: number; answered: number };
  lastEvent: { seq: number; kind: string; state: string | null } | null;
}

export interface KeptStrings {
  items: Array<{ text: string; truncated: boolean }>;
  omitted: number;
}

export interface FlaggedNotSent {
  count: number;
  reasons: Record<string, number>;
}

/** The stored count, checked as the kept list is: a value of another shape is refused, and the reasons must add up to the count. */
export function checkFlaggedNotSent(count: unknown, reasons: unknown): FlaggedNotSent | null {
  if (count === null || count === undefined) return null;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || typeof reasons !== 'object' || reasons === null || Array.isArray(reasons)) {
    throw new Error('unexpected flagged not sent');
  }
  const entries = Object.entries(reasons as Record<string, unknown>);
  if (!entries.every(([, n]) => typeof n === 'number' && Number.isInteger(n) && n > 0)) throw new Error('unexpected flagged not sent');
  const sum = entries.reduce((total, [, n]) => total + (n as number), 0);
  if (sum !== count) throw new Error('unexpected flagged not sent');
  return { count, reasons: Object.fromEntries(entries) as Record<string, number> };
}

/** The stored list, checked: a value of another shape is refused, never shown half-read. */
function checkKept(value: unknown): KeptStrings | null {
  if (value === null) return null;
  const record = value as { items?: unknown; omitted?: unknown };
  if (
    typeof value !== 'object' || !Array.isArray(record.items) || typeof record.omitted !== 'number' ||
    !Number.isInteger(record.omitted) || record.omitted < 0 ||
    !record.items.every((item: unknown) =>
      typeof item === 'object' && item !== null &&
      typeof (item as { text?: unknown }).text === 'string' && typeof (item as { truncated?: unknown }).truncated === 'boolean')
  ) {
    throw new Error('unexpected kept strings');
  }
  const items = record.items as Array<{ text: string; truncated: boolean }>;
  return { items: items.map((item) => ({ text: item.text, truncated: item.truncated })), omitted: record.omitted };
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
        select: {
          state: true, errorCode: true, improvedBlocks: true, lowConfidence: true, lowConfidenceCount: true,
          document: { select: { keptSource: true } },
        },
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

      const counted = await tx.$queryRaw<Array<{ asked: number; answered: number }>>`
        SELECT count(DISTINCT subject_id) FILTER (WHERE event = 'reserved')::int AS asked,
               count(DISTINCT subject_id) FILTER (WHERE event = 'settled' AND status = 'success')::int AS answered
          FROM ledger_events WHERE job_id = ${jobId}::uuid AND stage = 'engine'
      `;
      const settled = await tx.$queryRaw<Array<{ asked: number; answered: number }>>`
        SELECT (payload->>'parts_total')::int AS asked, (payload->>'parts_answered')::int AS answered
          FROM job_events WHERE job_id = ${jobId}::uuid AND kind = 'output_stored' AND payload ? 'parts_total'
         ORDER BY seq DESC LIMIT 1
      `;
      const notSent = await tx.$queryRaw<Array<{ count: number | null; reasons: unknown }>>`
        SELECT (payload->>'flagged_not_sent')::int AS count, payload->'flagged_not_sent_reasons' AS reasons
          FROM job_events WHERE job_id = ${jobId}::uuid AND kind = 'output_stored' AND payload ? 'flagged_not_sent'
         ORDER BY seq DESC LIMIT 1
      `;
      const source = settled[0] ?? counted[0];
      const strings = { asked: Number(source?.asked ?? 0), answered: Number(source?.answered ?? 0) };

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
        keptStrings: checkKept(job.document?.keptSource ?? null),
        flaggedNotSent: checkFlaggedNotSent(notSent[0]?.count, notSent[0]?.reasons),
        units,
        strings,
        lastEvent,
      };
    },
    { isolationLevel: 'RepeatableRead', timeout: STATUS_TX_TIMEOUT_MS, maxWait: STATUS_TX_MAX_WAIT_MS },
  );
}
