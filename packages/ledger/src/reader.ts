import type { TxLike } from './fenced';

export interface Totals {
  logicalCalls: number;
  attempts: number;
  tokensIn: number;
  tokensOut: number;
  costMicros: number;
  unknownCostAttempts: number;
  possiblyPaidAttempts: number;
  possiblyPaidMicros: number;
}

export interface JobLedger {
  stages: Array<Totals & { stage: string }>;
  total: Totals;
}

type GroupRow = { stage: string; logicalCalls: string; attempts: string; tokensIn: string; tokensOut: string; costMicros: string; unknownCostAttempts: string; possiblyPaidAttempts: string; possiblyPaidMicros: string };

export async function readJobLedger(db: TxLike, jobId: string): Promise<JobLedger> {
  const rows = (await db.$queryRaw`
    SELECT
      r.stage AS "stage",
      COUNT(DISTINCT (r.subject_id, r.turn_index))::text AS "logicalCalls",
      COUNT(*)::text AS "attempts",
      COALESCE(SUM(s.tokens_in), 0)::text AS "tokensIn",
      COALESCE(SUM(s.tokens_out), 0)::text AS "tokensOut",
      COALESCE(SUM(s.cost_micros), 0)::text AS "costMicros",
      (COUNT(*) FILTER (WHERE s.event = 'settled' AND s.cost_micros IS NULL))::text AS "unknownCostAttempts",
      (COUNT(*) FILTER (WHERE s.id IS NULL))::text AS "possiblyPaidAttempts",
      COALESCE(SUM(r.estimated_cost_micros) FILTER (WHERE s.id IS NULL), 0)::text AS "possiblyPaidMicros"
    FROM ledger_events AS r
    LEFT JOIN ledger_events AS s
      ON s.job_id = r.job_id
     AND s.subject_id = r.subject_id
     AND s.turn_index = r.turn_index
     AND s.stage = r.stage
     AND s.attempt = r.attempt
     AND s.event = 'settled'
    WHERE r.job_id = ${jobId}::uuid
      AND r.event = 'reserved'
    GROUP BY r.stage
    ORDER BY r.stage
  `) as unknown as GroupRow[];

  const stages = rows.map((row) => ({
    stage: row.stage,
    logicalCalls: Number(row.logicalCalls),
    attempts: Number(row.attempts),
    tokensIn: Number(row.tokensIn),
    tokensOut: Number(row.tokensOut),
    costMicros: Number(row.costMicros),
    unknownCostAttempts: Number(row.unknownCostAttempts),
    possiblyPaidAttempts: Number(row.possiblyPaidAttempts),
    possiblyPaidMicros: Number(row.possiblyPaidMicros),
  }));

  const total: Totals = {
    logicalCalls: 0,
    attempts: 0,
    tokensIn: 0,
    tokensOut: 0,
    costMicros: 0,
    unknownCostAttempts: 0,
    possiblyPaidAttempts: 0,
    possiblyPaidMicros: 0,
  };
  for (const stage of stages) {
    for (const key of Object.keys(total) as Array<keyof Totals>) total[key] += stage[key];
  }
  return { stages, total };
}

type SuccessRow = { attempt: number; costMicros: string | null };

export interface SettledSuccess {
  attempt: number;
  status: 'success';
  costMicros: number | null;
}

export async function findSettledSuccess(
  db: TxLike,
  q: { jobId: string; subjectId: string; turnIndex?: number; stage: string },
): Promise<SettledSuccess | null> {
  const turnIndex = q.turnIndex ?? 0;
  const rows = (await db.$queryRaw`
    SELECT attempt, cost_micros::text AS "costMicros"
    FROM ledger_events
    WHERE job_id = ${q.jobId}::uuid
      AND subject_id = ${q.subjectId}::text
      AND turn_index = ${turnIndex}::int
      AND stage = ${q.stage}::text
      AND event = 'settled'
      AND status = 'success'
    ORDER BY attempt
    LIMIT 1
  `) as unknown as SuccessRow[];
  const row = rows[0];
  if (row === undefined) return null;
  return {
    attempt: Number(row.attempt),
    status: 'success',
    costMicros: row.costMicros === null ? null : Number(row.costMicros),
  };
}

type UnknownRow = { subjectId: string; turnIndex: number; stage: string; attempt: number; reservedAt: Date };

export interface OutcomeUnknownEntry {
  subjectId: string;
  turnIndex: number;
  stage: string;
  attempt: number;
  reservedAt: Date;
}

export async function listOutcomeUnknown(
  db: TxLike,
  jobId: string,
  opts: { windowMs: number; now?: Date },
): Promise<OutcomeUnknownEntry[]> {
  if (!Number.isFinite(opts.windowMs) || opts.windowMs < 0) {
    throw Object.assign(new Error('windowMs must be a finite number >= 0'), { code: 'invalid_input' });
  }
  const cutoff = new Date((opts.now ?? new Date()).getTime() - opts.windowMs);
  const rows = (await db.$queryRaw`
    SELECT r.subject_id AS "subjectId", r.turn_index AS "turnIndex",
           r.stage AS "stage", r.attempt AS "attempt", r.created_at AS "reservedAt"
    FROM ledger_events AS r
    WHERE r.job_id = ${jobId}::uuid
      AND r.event = 'reserved'
      AND r.created_at < ${cutoff}::timestamptz
      AND NOT EXISTS (
        SELECT 1
        FROM ledger_events AS s
        WHERE s.job_id = r.job_id
          AND s.subject_id = r.subject_id
          AND s.turn_index = r.turn_index
          AND s.stage = r.stage
          AND s.attempt = r.attempt
          AND s.event = 'settled'
      )
    ORDER BY r.created_at, r.subject_id, r.turn_index, r.stage, r.attempt
  `) as unknown as UnknownRow[];
  return rows.map((row) => ({
    subjectId: row.subjectId,
    turnIndex: Number(row.turnIndex),
    stage: row.stage,
    attempt: Number(row.attempt),
    reservedAt: new Date(row.reservedAt.getTime()),
  }));
}
