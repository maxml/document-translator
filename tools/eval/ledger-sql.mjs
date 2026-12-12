// The ledger query of the measurement command. It is the SQL of `readJobLedger` in packages/ledger/src/reader.ts
// (per stage, over the reserved rows of one job joined to their settled rows), repeated here because the command
// has no Prisma client. tools/eval/measure.spec.mjs fails when this text and reader.ts drift apart.
export function ledgerSql(jobId) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(jobId)) throw new Error('job id is not a uuid');
  return `
    SELECT r.stage,
      COUNT(*), COALESCE(SUM(s.tokens_in), 0), COALESCE(SUM(s.tokens_out), 0), COALESCE(SUM(s.cost_micros), 0),
      COUNT(*) FILTER (WHERE s.event = 'settled' AND s.cost_micros IS NULL),
      COUNT(*) FILTER (WHERE s.id IS NULL),
      COALESCE(SUM(r.estimated_cost_micros) FILTER (WHERE s.id IS NULL), 0)
    FROM ledger_events AS r
    LEFT JOIN ledger_events AS s ON s.job_id = r.job_id AND s.subject_id = r.subject_id AND s.turn_index = r.turn_index
      AND s.stage = r.stage AND s.attempt = r.attempt AND s.event = 'settled'
    WHERE r.job_id = '${jobId}'::uuid AND r.event = 'reserved'
    GROUP BY r.stage ORDER BY r.stage`;
}
