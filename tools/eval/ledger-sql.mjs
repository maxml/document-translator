// The ledger query of the measurement command. It is the SQL of `readJobLedger` in packages/ledger/src/reader.ts
// (per stage, over the reserved rows of one job joined to their settled rows), repeated here because the command
// has no Prisma client. tools/eval/measure.spec.mjs fails when this text and reader.ts drift apart.
/**
 * Decodes the `psql -At -F '|'` output of the query below: one line per stage, a stage name and seven non-negative
 * integers. A line of any other shape is an error, never a NaN that the summary would add up as a number.
 */
export function parseLedgerRows(stdout) {
  return stdout
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((line) => {
      const fields = line.split('|');
      const numbers = fields.slice(1);
      if (fields.length !== 8 || fields[0] === '' || !numbers.every((n) => /^\d{1,15}$/.test(n))) {
        throw new Error(`ledger output is not a stage and seven whole numbers: ${JSON.stringify(line.slice(0, 120))}`);
      }
      const [attempts, tokensIn, tokensOut, costMicros, unknown, possibly, possiblyMicros] = numbers.map(Number);
      return {
        stage: fields[0],
        attempts,
        tokensIn,
        tokensOut,
        costMicros,
        unknownCostAttempts: unknown,
        possiblyPaidAttempts: possibly,
        possiblyPaidMicros: possiblyMicros,
      };
    });
}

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
