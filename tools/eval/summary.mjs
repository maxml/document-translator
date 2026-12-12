// The published numbers are computed here from the raw rows and nothing else, so `measure.mjs --from <dir>` can
// recompute them with no stack, no engine and no database.
import { addStats, chrfScore, chrfStats, emptyStats, percentile } from './chrf.mjs';

/**
 * A raw row, one per golden document:
 * { name, state, latencyMs, hypothesis, reference, source, jobId, ledger, lowConfidenceCount }
 * where ledger is null when no ledger was read, or { stages: [{ stage, attempts, costMicros,
 * unknownCostAttempts, possiblyPaidAttempts, possiblyPaidMicros }] }, and source (the golden input) may be absent in
 * rows saved by an older version. A row counts as good only when its state is 'succeeded' and its output is not
 * empty; every other row is a failure, is left out of quality and latency, and is shown in the failure count.
 */
export function stateOf(row) {
  if (row.state === 'succeeded' && (typeof row.hypothesis !== 'string' || row.hypothesis.trim() === '')) return 'empty_output';
  return row.state;
}

export function summarize(rows, meta) {
  const done = rows.filter((r) => stateOf(r) === 'succeeded');
  let total = emptyStats();
  let copy = emptyStats();
  let copyKnown = done.length > 0;
  const perDoc = [];
  for (const r of done) {
    const stats = chrfStats(r.hypothesis, r.reference);
    total = addStats(total, stats);
    if (typeof r.source === 'string') copy = addStats(copy, chrfStats(r.source, r.reference));
    else copyKnown = false;
    perDoc.push({ name: r.name, chrf: round1(chrfScore(stats)), latencyMs: r.latencyMs });
  }
  const latencies = done.map((r) => r.latencyMs);
  const score = done.length === 0 ? null : round1(chrfScore(total));
  const baseline = copyKnown ? round1(chrfScore(copy)) : null;
  const failures = {};
  for (const r of rows) if (stateOf(r) !== 'succeeded') failures[stateOf(r)] = (failures[stateOf(r)] ?? 0) + 1;
  return {
    measured_path: meta.path,
    improvement_stage: improvementStage(rows),
    documents: rows.length,
    succeeded: done.length,
    failed: rows.length - done.length,
    failures,
    quality: {
      measure: 'chrF, corpus level, character 1 to 6 grams, NFC, beta 2, against the reference translation',
      score,
      sample_size: done.length,
      // What the same measure gives when the output is the untranslated input. A score at or under this is no
      // better than copying the file, whatever the number looks like.
      copy_baseline: baseline,
      above_copy_baseline: score === null || baseline === null ? null : score > baseline,
      low_confidence_blocks: rows.some((r) => typeof r.lowConfidenceCount === 'number')
        ? rows.reduce((n, r) => n + (r.lowConfidenceCount ?? 0), 0)
        : null,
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
}

function round1(x) {
  return Math.round(x * 10) / 10;
}

function stagesOf(row) {
  return row.ledger?.stages ?? [];
}

const unread = (rows) => rows.length === 0 || rows.some((r) => r.ledger === null || r.ledger === undefined);

/** Which stages besides the engine made calls, read from the ledger rows; 'not measured' when no ledger was read. */
function improvementStage(rows) {
  if (unread(rows)) return 'not measured (no ledger read)';
  const names = new Set();
  for (const r of rows) for (const s of stagesOf(r)) if (s.stage !== 'engine' && s.attempts > 0) names.add(s.stage);
  return names.size > 0
    ? `ran: the ledger has calls of the stage ${[...names].sort().join(', ')}`
    : 'did not run: the ledger has no call outside the engine stage';
}

function costOf(rows, succeeded) {
  if (unread(rows)) return { status: 'not measured', reason: 'no ledger was read' };
  // A job with no ledger row at all made no engine call and no model call: every block came from the memo (the memo
  // is shared by all accounts, so a second run on the same stack is served from it), or this is not the database
  // the stack writes to. Either way its cost is not the cost of translating the document, so it is not averaged.
  const silent = rows.filter((r) => stagesOf(r).length === 0 && stateOf(r) === 'succeeded').length;
  const byStage = {};
  let totalMicros = 0;
  let unknown = 0;
  let possiblyPaid = 0;
  let possiblyPaidMicros = 0;
  for (const r of rows) {
    for (const s of stagesOf(r)) {
      const entry = (byStage[s.stage] ??= { attempts: 0, cost_micros: 0 });
      entry.attempts += s.attempts;
      entry.cost_micros += s.costMicros;
      totalMicros += s.costMicros;
      unknown += s.unknownCostAttempts;
      possiblyPaid += s.possiblyPaidAttempts;
      possiblyPaidMicros += s.possiblyPaidMicros ?? 0;
    }
  }
  if (silent === succeeded && silent > 0) {
    return {
      status: 'not measured',
      reason: 'no succeeded job has a ledger row: the blocks were served from the memo of an earlier run, or the ledger read is not the stack database',
    };
  }
  const note = [];
  if (silent > 0) note.push(`${silent} succeeded job(s) have no ledger row (served from the memo, or a wrong database); the per-document figure is withheld`);
  if (succeeded !== rows.length) note.push('documents that failed are included in the cost: they were paid for');
  return {
    status: unknown > 0 || silent > 0 ? 'partly unknown' : 'measured',
    documents: rows.length,
    jobs_without_ledger_rows: silent,
    total_cost_micros: totalMicros,
    cost_micros_per_document: silent > 0 ? null : Math.round(totalMicros / rows.length),
    unpriced_attempts: unknown,
    possibly_paid_attempts: possiblyPaid,
    possibly_paid_micros: possiblyPaidMicros,
    by_stage: byStage,
    note: note.length === 0 ? undefined : note.join('; '),
  };
}

export function formatSummary(s) {
  const lines = [];
  lines.push(`measured path:       ${s.measured_path}`);
  lines.push(`improvement stage:   ${s.improvement_stage}`);
  const why = Object.entries(s.failures ?? {})
    .map(([k, n]) => `${k} ${n}`)
    .join(', ');
  lines.push(`documents:           ${s.documents} (succeeded ${s.succeeded}, failed ${s.failed}${why === '' ? '' : `: ${why}`})`);
  lines.push(`quality (chrF):      ${s.quality.score === null ? 'not measured' : s.quality.score} on n=${s.quality.sample_size}`);
  lines.push(
    `copy baseline:       ${s.quality.copy_baseline === null ? 'not measured' : s.quality.copy_baseline} (chrF of the untranslated input)${
      s.quality.above_copy_baseline === false ? ' - THE OUTPUT SCORES NO HIGHER THAN COPYING THE INPUT' : ''
    }`,
  );
  if (s.quality.low_confidence_blocks !== null) lines.push(`kept as source:      ${s.quality.low_confidence_blocks} blocks flagged low confidence by the job status`);
  lines.push(`latency p50 / p95:   ${fmtMs(s.latency_ms.p50)} / ${fmtMs(s.latency_ms.p95)} ms on n=${s.latency_ms.sample_size}`);
  lines.push(`latency definition:  ${s.latency_ms.definition}`);
  if (s.cost.status === 'not measured') {
    lines.push(`cost per document:   not measured (${s.cost.reason})`);
  } else {
    const per = s.cost.cost_micros_per_document === null ? 'not measured' : `${s.cost.cost_micros_per_document} micro-dollars`;
    lines.push(
      `cost per document:   ${per} over ${s.cost.documents} documents (${s.cost.status}; unpriced attempts ${s.cost.unpriced_attempts}, possibly paid ${s.cost.possibly_paid_attempts}, jobs with no ledger row ${s.cost.jobs_without_ledger_rows})`,
    );
    if (s.cost.note) lines.push(`  note: ${s.cost.note}`);
    for (const [stage, v] of Object.entries(s.cost.by_stage)) lines.push(`  stage ${stage}: ${v.attempts} attempts, ${v.cost_micros} micro-dollars`);
  }
  for (const d of s.per_document) lines.push(`  ${d.name}: chrF ${d.chrf}, ${d.latencyMs} ms`);
  return lines.join('\n');
}

function fmtMs(v) {
  return v === null ? 'not measured' : String(v);
}
