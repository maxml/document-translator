// THE FIRST VERSION of tools/eval/chrf.mjs, kept unchanged below this line as the mutant of the chrF probe: the
// probe is run against it with `run.sh --before-fix` to show that the comparison goes red on it. Do not import it.
// chrF: character n-gram F-score (Popovic 2015), the one translation quality number this repository reports.
// Character n-grams of order 1 to 6 with whitespace removed, beta 2 (recall counts twice as much as precision),
// no word n-grams. The corpus score adds the n-gram counts of all documents first and divides once, so a long
// document weighs more than a short one. This is our own implementation of the published definition. It was compared
// with sacrebleu 2.6.0 (default chrF settings) on the saved golden-set rows by tools/eval/sacrebleu-check.py; its
// output is docs/evidence/quality/engine-alone-20261212/sacrebleu-check.json: corpus 59.245 there against 59.2 here,
// each of the seven per-document scores equal to one decimal, copy baseline 8.15 there against 8.1 here (it differs
// in the second decimal). sacrebleu smooths an order with no match by a tiny epsilon. The tests pin two further pairs.

export const MAX_ORDER = 6;
export const BETA = 2;

function grams(text, order) {
  // NFC first: the same Ukrainian letter must not score differently because one side was decomposed (for example
  // a letter with a breve written as base letter plus combining mark). Whitespace is removed as sacrebleu does.
  const chars = [...text.normalize('NFC').replace(/\s+/g, '')];
  const counts = new Map();
  for (let i = 0; i + order <= chars.length; i++) {
    const g = chars.slice(i, i + order).join('');
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  return counts;
}

/** Counts per order: how many n-grams the hypothesis has, the reference has, and how many they share. */
export function chrfStats(hypothesis, reference) {
  const stats = [];
  for (let order = 1; order <= MAX_ORDER; order++) {
    const h = grams(hypothesis, order);
    const r = grams(reference, order);
    let hyp = 0;
    let ref = 0;
    let match = 0;
    for (const n of h.values()) hyp += n;
    for (const n of r.values()) ref += n;
    for (const [g, n] of h) match += Math.min(n, r.get(g) ?? 0);
    stats.push({ hyp, ref, match });
  }
  return stats;
}

export function addStats(a, b) {
  return a.map((s, i) => ({ hyp: s.hyp + b[i].hyp, ref: s.ref + b[i].ref, match: s.match + b[i].match }));
}

export function emptyStats() {
  return Array.from({ length: MAX_ORDER }, () => ({ hyp: 0, ref: 0, match: 0 }));
}

/** The score, 0 to 100, from summed counts. An order with no n-grams on a side is skipped, as sacrebleu does. */
export function chrfScore(stats) {
  const b2 = BETA * BETA;
  let sum = 0;
  let used = 0;
  for (const { hyp, ref, match } of stats) {
    if (hyp === 0 || ref === 0) continue;
    used += 1;
    const precision = match / hyp;
    const recall = match / ref;
    const denominator = b2 * precision + recall;
    sum += denominator === 0 ? 0 : ((1 + b2) * precision * recall) / denominator;
  }
  return used === 0 ? 0 : (100 * sum) / used;
}

export function chrf(hypothesis, reference) {
  return chrfScore(chrfStats(hypothesis, reference));
}

/** Nearest-rank percentile: the smallest value with at least p percent of the sample at or below it. */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((x, y) => x - y);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}
