import type { StoredTurn } from '@document-translator/llm';
import type { TxLike } from '@document-translator/ledger';
import type { QueueFencedTx } from '@document-translator/translate';

export type Outcome = 'improved' | 'kept_engine' | 'skipped';

export interface ImprovementRecord {
  jobId: string;
  unitId: string;
  position: number;
  reason: string;
  engineText: string;
  outcome: Outcome;
  improvedText: string | null;
  /** Why the stage did not improve the unit: a gateway failure code, `max_turns`, `no_accepted_edit`, ... */
  note: string | null;
  turns: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A Markdown unit is named by its row id (a uuid); anything else (a PDF string's `pdf-<hash>`) has no row in `units`. */
const isUuid = (subject: string): boolean => UUID.test(subject);

/** The record of this subject, when an earlier delivery wrote one: what it did and the text it improved to. */
export async function readRecord(db: TxLike, jobId: string, subjectId: string): Promise<{ outcome: Outcome; improvedText: string | null } | null> {
  const rows = (await db.$queryRaw`
    SELECT outcome, improved_text AS "improvedText" FROM improvements WHERE job_id = ${jobId}::uuid AND subject_id = ${subjectId}`) as Array<{
    outcome: Outcome;
    improvedText: string | null;
  }>;
  return rows[0] ?? null;
}

/** The turns of this unit that were paid for in an earlier delivery. */
export async function loadTurns(db: TxLike, jobId: string, unitId: string): Promise<Map<number, StoredTurn>> {
  const rows = (await db.$queryRaw`
    SELECT turn_index AS "turn", answer FROM improve_turns
    WHERE job_id = ${jobId}::uuid AND subject_id = ${unitId}`) as Array<{ turn: number; answer: StoredTurn }>;
  return new Map(rows.map((row) => [row.turn, row.answer]));
}

/** Runs in the fenced write of the gateway's settlement. */
export async function storeTurn(tx: TxLike, jobId: string, unitId: string, turn: number, answer: StoredTurn): Promise<void> {
  // The gateway hands over answers that are already storable (no NUL, no lone surrogate), the same text it returned live.
  const stored = JSON.stringify(answer);
  await tx.$executeRaw`
    INSERT INTO improve_turns (job_id, subject_id, turn_index, answer)
    VALUES (${jobId}::uuid, ${unitId}, ${turn}::int, ${stored}::jsonb)
    ON CONFLICT DO NOTHING`;
}

/**
 * Runs in the fenced write that stores the unit's result: the improvement record, the counter of the job and the job
 * event that the status reader passes on. A record that exists is never replaced.
 */
export async function writeRecord(tx: QueueFencedTx, record: ImprovementRecord): Promise<void> {
  // The count follows the unit result that shares this transaction, so it is right even when the record cannot be kept.
  if (record.outcome === 'improved') {
    await tx.$executeRaw`UPDATE jobs SET improved_blocks = improved_blocks + 1 WHERE id = ${record.jobId}::uuid`;
  }
  const payload = {
    stage: 'improve', position: record.position, outcome: record.outcome, reason: record.reason, note: record.note, turns: record.turns,
  };
  // The record and the event are optional, the unit result that shares this transaction is not: a failing statement
  // must roll back to its savepoint and leave the transaction usable, or the unit could never be written.
  const kept = await optionally(tx, async () => {
    const inserted = (await tx.$queryRaw`
      INSERT INTO improvements (job_id, subject_id, unit_id, reason, engine_text, outcome, improved_text, note, turns)
      VALUES (${record.jobId}::uuid, ${record.unitId}, ${isUuid(record.unitId) ? record.unitId : null}::uuid, ${record.reason}, ${record.engineText},
              ${record.outcome}, ${record.improvedText}, ${record.note}, ${record.turns}::int)
      ON CONFLICT DO NOTHING
      RETURNING subject_id`) as unknown[];
    if (inserted.length === 0) return;
    await tx.$executeRaw`SELECT public.append_job_event(${record.jobId}::uuid, 'improvement', ${JSON.stringify(payload)}::jsonb)`;
  });
  if (!kept) {
    // Say that the record is missing, so that a failure that repeats is seen in the job's events and not only absent.
    const lost = { ...payload, note: 'record_unavailable' };
    await optionally(tx, async () => {
      await tx.$executeRaw`SELECT public.append_job_event(${record.jobId}::uuid, 'improvement', ${JSON.stringify(lost)}::jsonb)`;
    });
  }
}

/** Runs the statements under a savepoint; true when they went through, false when they failed and were rolled back. */
async function optionally(tx: QueueFencedTx, work: () => Promise<void>): Promise<boolean> {
  await tx.$executeRaw`SAVEPOINT improvement_optional`;
  try {
    await work();
  } catch {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT improvement_optional`;
    return false;
  }
  await tx.$executeRaw`RELEASE SAVEPOINT improvement_optional`;
  return true;
}
