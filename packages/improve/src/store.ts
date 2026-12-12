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

/** The turns of this unit that were paid for in an earlier delivery. */
export async function loadTurns(db: TxLike, jobId: string, unitId: string): Promise<Map<number, StoredTurn>> {
  const rows = (await db.$queryRaw`
    SELECT turn_index AS "turn", answer FROM improve_turns
    WHERE job_id = ${jobId}::uuid AND subject_id = ${unitId}`) as Array<{ turn: number; answer: StoredTurn }>;
  return new Map(rows.map((row) => [row.turn, row.answer]));
}

/** Runs in the fenced write of the gateway's settlement. */
export async function storeTurn(tx: TxLike, jobId: string, unitId: string, turn: number, answer: StoredTurn): Promise<void> {
  // A NUL character in a string cannot be stored in jsonb, and a paid answer must always be storable: it is removed.
  const stored = JSON.stringify(answer, (_key, value: unknown) => (typeof value === 'string' ? value.replaceAll('\u0000', '') : value));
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
  // The record is optional, the unit result that shares this transaction is not: a failing statement of the record must
  // roll back to here and leave the transaction usable, or the unit could never be written.
  await tx.$executeRaw`SAVEPOINT improvement_record`;
  try {
    await insertRecord(tx, record);
  } catch {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT improvement_record`;
    return;
  }
  await tx.$executeRaw`RELEASE SAVEPOINT improvement_record`;
}

async function insertRecord(tx: QueueFencedTx, record: ImprovementRecord): Promise<void> {
  const inserted = (await tx.$queryRaw`
    INSERT INTO improvements (job_id, unit_id, reason, engine_text, outcome, improved_text, note, turns)
    VALUES (${record.jobId}::uuid, ${record.unitId}::uuid, ${record.reason}, ${record.engineText}, ${record.outcome},
            ${record.improvedText}, ${record.note}, ${record.turns}::int)
    ON CONFLICT DO NOTHING
    RETURNING unit_id`) as unknown[];
  if (inserted.length === 0) return;
  if (record.outcome === 'improved') {
    await tx.$executeRaw`UPDATE jobs SET improved_blocks = improved_blocks + 1 WHERE id = ${record.jobId}::uuid`;
  }
  const payload = {
    stage: 'improve', position: record.position, outcome: record.outcome, reason: record.reason, note: record.note, turns: record.turns,
  };
  await tx.$executeRaw`SELECT public.append_job_event(${record.jobId}::uuid, 'improvement', ${JSON.stringify(payload)}::jsonb)`;
}
