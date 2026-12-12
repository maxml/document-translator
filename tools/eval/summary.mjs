// The published numbers are computed here from the raw rows and nothing else, so `measure.mjs --from <dir>` can
// recompute them with no stack, no engine and no database.
import { addStats, chrfScore, chrfStats, emptyStats, percentile } from './chrf.mjs';

/**
 * A raw row, one per golden document:
 * { name, state, latencyMs, hypothesis, reference, jobId, ledger }
 * where ledger is null when no ledger was read, or { stages: [{ stage, attempts, costMicros,
 * unknownCostAttempts, possiblyPaidAttempts, possiblyPaidMicros }] }.
 * Only rows whose state is 'succeeded' are scored for quality and latency; the others are counted as failures.
 */
export function summarize(rows, meta) {
  const done = rows.filter((r) => r.state === 'succeeded');
  let total = emptyStats();
  const perDoc = [];
  for (const r of done) {
    const stats = chrfStats(r.hypothesis, r.reference);
    total = addStats(total, stats);
    perDoc.push({ name: r.name, chrf: round1(chrfScore(stats)), latencyMs: r.latencyMs });
  }
  const latencies = done.map((r) => r.latencyMs);
  const summary = {
    measured_path: meta.path,
    improvement_stage: improvementStage(rows),
    documents: rows.length,
    succeeded: done.length,
    failed: rows.length - done.length,
    quality: {
      measure: 'chrF, corpus level, character 1 to 6 grams, beta 2, against the reference translation',
      score: done.length === 0 ? null : round1(chrfScore(total)),
      sample_size: done.length,
    },
    latency_ms: {
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      sample_size: latencies.length,
      definition: meta.latencyDefinition,
    },
    cost: costOf(rows, done.length),
    per_document: perDoc,
  };
  return summary;
}

function round1(x) {
  return Math.round(x * 10) / 10;
}

function stagesOf(row) {
  return row.ledger?.stages ?? [];
}

/** Which stages made calls, read from the ledger rows; 'not measured' when no ledger was read. */
function improvementStage(rows) {
  if (rows.length === 0 || rows.some((r) => r.ledger === null || r.ledger === undefined)) return 'not measured (no ledger read)';
  const improved = rows.some((r) => stagesOf(r).some((s) => s.stage === 'improve' && s.attempts > 0));
  return improved ? 'ran: the ledger has improve-stage calls' : 'did not run: the ledger has no improve-stage call';
}

function costOf(rows, succeeded) {
  if (rows.length === 0 || rows.some((r) => r.ledger === null || r.ledger === undefined)) {
    return { status: 'not measured', reason: 'no ledger was read' };
  }
  const byStage = {};
  let totalMicros = 0;
  let unknown = 0;
  let possiblyPaid = 0;
  for (const r of rows) {
    for (const s of stagesOf(r)) {
      const entry = (byStage[s.stage] ??= { attempts: 0, cost_micros: 0 });
      entry.attempts += s.attempts;
      entry.cost_micros += s.costMicros;
      totalMicros += s.costMicros;
      unknown += s.unknownCostAttempts;
      possiblyPaid += s.possiblyPaidAttempts;
    }
  }
  return {
    status: unknown > 0 ? 'partly unknown' : 'measured',
    documents: rows.length,
    total_cost_micros: totalMicros,
    cost_micros_per_document: rows.length === 0 ? null : Math.round(totalMicros / rows.length),
    unpriced_attempts: unknown,
    possibly_paid_attempts: possiblyPaid,
    by_stage: byStage,
    note: succeeded === rows.length ? undefined : 'documents that failed are included in the cost: they were paid for',
  };
}

export function formatSummary(s) {
  const lines = [];
  lines.push(`measured path:       ${s.measured_path}`);
  lines.push(`improvement stage:   ${s.improvement_stage}`);
  lines.push(`documents:           ${s.documents} (succeeded ${s.succeeded}, failed ${s.failed})`);
  lines.push(`quality (chrF):      ${s.quality.score === null ? 'not measured' : s.quality.score} on n=${s.quality.sample_size}`);
  lines.push(`latency p50 / p95:   ${fmtMs(s.latency_ms.p50)} / ${fmtMs(s.latency_ms.p95)} ms on n=${s.latency_ms.sample_size}`);
  lines.push(`latency definition:  ${s.latency_ms.definition}`);
  if (s.cost.status === 'not measured') {
    lines.push(`cost per document:   not measured (${s.cost.reason})`);
  } else {
    lines.push(
      `cost per document:   ${s.cost.cost_micros_per_document} micro-dollars over ${s.cost.documents} documents (${s.cost.status}; unpriced attempts ${s.cost.unpriced_attempts}, possibly paid ${s.cost.possibly_paid_attempts})`,
    );
    for (const [stage, v] of Object.entries(s.cost.by_stage)) lines.push(`  stage ${stage}: ${v.attempts} attempts, ${v.cost_micros} micro-dollars`);
  }
  for (const d of s.per_document) lines.push(`  ${d.name}: chrF ${d.chrf}, ${d.latencyMs} ms`);
  return lines.join('\n');
}

function fmtMs(v) {
  return v === null ? 'not measured' : String(v);
}
