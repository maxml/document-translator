// The published numbers are computed here from the raw rows and nothing else, so `measure.mjs --from <dir>` can
// recompute them with no stack, no engine and no database.
import { addStats, chrf, chrfScore, chrfStats, emptyStats, percentile } from './chrf.mjs';

// A document is complete only when it keeps the line structure of the reference, is not much shorter than the
// reference, and leaves no line in the source language that the reference translates. 0.75 is a design choice, not a
// measurement: the lowest ratio of the saved real run is 0.89, and a cut of more than a quarter is not a translation.
export const MIN_LENGTH_RATIO = 0.75;

/** How a problem is handled by the exit code: 'run' and 'ledger' exit 1, 'quality' alone exits 4. */
const QUALITY_REASONS = new Set(['copied_output', 'no_better_than_copy', 'incomplete']);

const squash = (text) => text.normalize('NFC').replace(/\s+/g, '');
const lineKey = (line) => line.normalize('NFC').replace(/\s+/g, ' ').trim();
const nonBlankLines = (text) => text.split('\n').map(lineKey).filter((l) => l !== '');

/**
 * Why this output is not a whole translation of its document, or null. This is what a per-document score against the
 * copy cannot see: a document cut after its first half still scores far above its own copy. It sees a changed
 * number of lines, an output much shorter than the reference, and lines left in the source language that the
 * reference translates. It cannot see an output of the right shape and length whose content is wrong (another text of
 * the same size, a mistranslation, a line half translated), and a cut that is under a quarter of the reference. chrF
 * against the reference is the only judge of those.
 */
export function incompleteReason(hypothesis, source, reference) {
  const out = nonBlankLines(hypothesis);
  const ref = nonBlankLines(reference);
  if (out.length !== ref.length) return `${out.length} non-blank lines, the reference has ${ref.length}`;
  const ratio = [...squash(hypothesis)].length / [...squash(reference)].length;
  if (ratio < MIN_LENGTH_RATIO) return `${Math.round(ratio * 100)} percent of the reference length (minimum ${MIN_LENGTH_RATIO * 100})`;
  // A line is left in the source language when it is closer to the source line than to the reference line, in a place
  // where the reference differs from the source. Comparing closeness rather than equality means that a source line with
  // a character added or changed is still caught. The lines are aligned because their number is the reference's; when the
  // source has another number of lines, only equal lines can be compared.
  const src = nonBlankLines(source);
  let left;
  if (src.length === ref.length) {
    left = out.filter((l, i) => src[i] !== ref[i] && chrf(l, src[i]) > chrf(l, ref[i])).length;
  } else {
    const sourceLines = new Set(src);
    const refLines = new Set(ref);
    left = out.filter((l) => sourceLines.has(l) && !refLines.has(l)).length;
  }
  if (left > 0) return `${left} line(s) left in the source language that the reference translates`;
  return null;
}

/**
 * Judges one row against the golden entry of its document: null when it is a whole translation that scores above its
 * own untranslated copy, else { reason, detail }. A row that is not a success of the job is judged by its state.
 */
function judge(row, gold) {
  if (row.state !== 'succeeded') return { reason: String(row.state), detail: '' };
  if (typeof row.hypothesis !== 'string' || row.hypothesis.trim() === '') return { reason: 'empty_output', detail: '' };
  if (squash(row.hypothesis) === squash(gold.source)) return { reason: 'copied_output', detail: 'the output is the untranslated input' };
  const incomplete = incompleteReason(row.hypothesis, gold.source, gold.reference);
  if (incomplete !== null) return { reason: 'incomplete', detail: incomplete };
  const own = chrf(row.hypothesis, gold.reference);
  const copy = chrf(gold.source, gold.reference);
  if (!(own > copy)) return { reason: 'no_better_than_copy', detail: `chrF ${round1(own)} against ${round1(copy)} for its own untranslated copy` };
  return null;
}

/**
 * A raw row, one per golden document:
 * { name, state, latencyMs, hypothesis, jobId, ledger, ledgerError, lowConfidenceCount }
 * where ledger is null when no ledger was read (ledgerError says why when one was configured), or
 * { stages: [{ stage, attempts, costMicros, unknownCostAttempts, possiblyPaidAttempts, possiblyPaidMicros }] }.
 *
 * `meta.golden` is a Map from document name to { source, reference }: the only authority for both texts, so a row
 * cannot bring its own. A summary cannot be built without it, and cannot be built from an empty golden set or an entry
 * with an empty text.
 *
 * Every golden document must have exactly one row that is a whole translation scoring above its own copy. Any other
 * document is a problem that names it, and while one exists no quality number is produced. `ok` is true only when
 * there is no problem of any kind.
 */
const STAGE_NUMBERS = ['attempts', 'costMicros', 'unknownCostAttempts', 'possiblyPaidAttempts', 'possiblyPaidMicros'];

/** Why a ledger object (a saved one is not trusted) is not a list of stages with whole non-negative numbers, or null. */
export function ledgerFault(ledger) {
  if (!Array.isArray(ledger?.stages)) return 'ledger has no stages array';
  for (const s of ledger.stages) {
    if (typeof s?.stage !== 'string' || s.stage === '') return 'a ledger stage has no name';
    for (const k of STAGE_NUMBERS) if (!Number.isSafeInteger(s[k]) || s[k] < 0) return `ledger stage ${s.stage}: ${k} is not a whole non-negative number`;
  }
  return null;
}

export function summarize(inputRows, meta) {
  // A ledger that is not well formed is unread, however it got into the row (a live read, a saved file, a hand-made one).
  const rows = inputRows.map((r) => {
    const fault = r.ledger === null || r.ledger === undefined ? null : ledgerFault(r.ledger);
    return fault === null ? r : { ...r, ledger: null, ledgerInvalid: fault };
  });
  const golden = meta.golden;
  if (!(golden instanceof Map) || golden.size === 0) throw new Error('summarize needs the golden set (a non-empty Map of name to source and reference)');
  for (const [name, g] of golden) {
    if (typeof g?.source !== 'string' || g.source.trim() === '' || typeof g?.reference !== 'string' || g.reference.trim() === '') {
      throw new Error(`golden document ${name} has no source or no reference`);
    }
  }
  const byName = new Map();
  for (const r of rows) byName.set(r.name, [...(byName.get(r.name) ?? []), r]);
  const problems = [];
  const good = [];
  const failures = {};
  const note = (document, reason, detail = '') => {
    problems.push({ document, reason, detail });
    failures[reason] = (failures[reason] ?? 0) + 1;
  };
  for (const [name, gold] of golden) {
    const own = byName.get(name) ?? [];
    if (own.length === 0) note(name, 'missing', 'no row for this golden document');
    else if (own.length > 1) note(name, 'duplicate', `${own.length} rows for this golden document`);
    else {
      const verdict = judge(own[0], gold);
      if (verdict === null) good.push(own[0]);
      else note(name, verdict.reason, verdict.detail);
    }
  }
  for (const name of byName.keys()) if (!golden.has(name)) note(name, 'unknown_document', 'not in the golden set');
  // A ledger read that failed does not touch the quality number, but the run is not ok.
  const withheld = problems.length > 0;
  for (const r of rows) {
    if (typeof r.ledgerError === 'string') problems.push({ document: r.name, reason: 'ledger_read_failed', detail: r.ledgerError });
    if (typeof r.ledgerInvalid === 'string') problems.push({ document: r.name, reason: 'ledger_invalid', detail: r.ledgerInvalid });
  }
  let total = emptyStats();
  let copy = emptyStats();
  const perDoc = [];
  for (const r of good) {
    const g = golden.get(r.name);
    const stats = chrfStats(r.hypothesis, g.reference);
    total = addStats(total, stats);
    copy = addStats(copy, chrfStats(g.source, g.reference));
    perDoc.push({ name: r.name, chrf: round1(chrfScore(stats)), latencyMs: r.latencyMs });
  }
  const latencies = good.map((r) => r.latencyMs);
  return {
    ok: problems.length === 0,
    problems: problems.map((p) => ({ ...p, kind: QUALITY_REASONS.has(p.reason) ? 'quality' : 'run' })),
    measured_path: meta.path,
    improvement_stage: improvementStage(rows, [...golden.keys()]),
    documents: golden.size,
    succeeded: good.length,
    failed: golden.size - good.length,
    failures,
    quality: {
      measure: 'chrF, corpus level, character 1 to 6 grams, NFC, beta 2, against the reference translation',
      // No quality number unless every golden document has its own whole translation that scores above its own copy.
      score: withheld ? null : round1(chrfScore(total)),
      sample_size: good.length,
      // What the same measure gives when the output is the untranslated input.
      copy_baseline: withheld ? null : round1(chrfScore(copy)),
      above_copy_baseline: withheld ? null : true,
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
    cost: costOf(rows, good.length, [...golden.keys()]),
    per_document: withheld ? [] : perDoc,
  };
}

function round1(x) {
  return Math.round(x * 10) / 10;
}

function stagesOf(row) {
  return row.ledger?.stages ?? [];
}

// The ledger counts as read only when every golden document has a row of its own with a well-formed ledger.
const unread = (rows, names) =>
  rows.length === 0 ||
  rows.some((r) => r.ledger === null || r.ledger === undefined) ||
  names.some((n) => !rows.some((r) => r.name === n));

/**
 * Which stages besides the engine made calls, read from the ledger rows. 'ran' needs a call of another stage. 'did not
 * run' is an observation of an absence, so it needs proof that the read could see the job: the ledger was read for
 * every golden document and holds at least one engine row with attempts above zero for each job. Otherwise (no
 * ledger, a wrong database, every block served from the memo) the answer is 'not measured'.
 */
function improvementStage(rows, expected) {
  if (unread(rows, expected)) return 'not measured (no ledger read)';
  const names = new Set();
  for (const r of rows) for (const s of stagesOf(r)) if (s.stage !== 'engine' && s.attempts > 0) names.add(s.stage);
  if (names.size > 0) return `ran: the ledger has calls of the stage ${[...names].sort().join(', ')}`;
  const seen = rows.every((r) => stagesOf(r).some((s) => s.stage === 'engine' && s.attempts > 0));
  return seen
    ? 'did not run: the ledger has engine calls for every job and no call outside the engine stage'
    : 'not measured (the ledger read holds no engine call for at least one job, so the absence of other stages is not shown)';
}

function costOf(rows, succeeded, expected) {
  if (unread(rows, expected)) return { status: 'not measured', reason: 'the ledger was not read, or not for every golden document' };
  // A job with no ledger row at all made no engine call and no model call: every block came from the memo (the memo
  // is shared by all accounts, so a second run on the same stack is served from it), or this is not the database
  // the stack writes to. Either way its cost is not the cost of translating the document, so it is not averaged.
  const silent = rows.filter((r) => stagesOf(r).length === 0 && r.state === 'succeeded').length;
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
    // A reservation with no settlement may have been paid for: the figure is not the whole cost, so it is not "measured".
    status: unknown > 0 || silent > 0 || possiblyPaid > 0 ? 'partly unknown' : 'measured',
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
    `copy baseline:       ${s.quality.copy_baseline === null ? 'not measured' : s.quality.copy_baseline} (chrF of the untranslated input)`,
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
