// chrF: character n-gram F-score (Popovic 2015), the one translation quality number this repository reports.
// Character n-grams of order 1 to 6 with whitespace removed, beta 2 (recall counts twice as much as precision),
// no word n-grams. The corpus score adds the n-gram counts of all documents first and divides once, so a long
// document weighs more than a short one. This is our own implementation of the published definition. It is compared
// with sacrebleu 2.6.0 (default chrF settings) to 0.001 on a fixed set of pairs and on the saved golden-set rows by
// tools/probes/chrf/run.sh (committed output under tools/probes/chrf/output/), and tools/eval/chrf.spec.mjs fails when
// any difference reaches 0.001. An earlier version averaged the F-score of each order instead of averaging precision and
// recall first and removed white space with the JavaScript whitespace class; it agreed with sacrebleu to one decimal on
// the golden rows and differed by up to 53.6 points on the fixed inputs of the probe (2.6 on a plain prefix pair). tools/eval/sacrebleu-check.py is the
// older one-decimal check of the saved engine run. The one deliberate difference is the NFC normalisation below.

export const MAX_ORDER = 6;
export const BETA = 2;

// The characters Python's str.split() treats as white space, which is what sacrebleu removes, as code point ranges.
// It is not the JavaScript whitespace class: Python also splits at U+001C to U+001F and at U+0085 and does not split
// at U+FEFF. Built from numbers so that no invisible character sits in this source.
const PYTHON_WHITESPACE_RANGES = [
  [0x09, 0x0d], [0x1c, 0x20], [0x85, 0x85], [0xa0, 0xa0], [0x1680, 0x1680], [0x2000, 0x200a],
  [0x2028, 0x2029], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000],
];
const hex = (code) => `\\u{${code.toString(16)}}`;
const PYTHON_WHITESPACE = new RegExp(
  `[${PYTHON_WHITESPACE_RANGES.map(([from, to]) => (from === to ? hex(from) : `${hex(from)}-${hex(to)}`)).join('')}]+`,
  'gu',
);

function grams(text, order) {
  // NFC first: the same Ukrainian letter must not score differently because one side was decomposed (for example
  // a letter with a breve written as base letter plus combining mark). sacrebleu does no normalisation, so this is the
  // one place where the two differ on purpose; the probe in tools/probes/chrf gives sacrebleu the NFC text.
  const chars = [...text.normalize('NFC').replace(PYTHON_WHITESPACE, '')];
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
    // sacrebleu does not count the hypothesis n-grams of an order for which the reference has none ("don't count hits
    // if no reference exists for that n-gram"). It changes nothing for one segment, where that order is skipped, but
    // it changes the sums of a corpus, so a short reference beside a longer hypothesis weighs the same here.
    stats.push({ hyp: ref > 0 ? hyp : 0, ref, match });
  }
  return stats;
}

export function addStats(a, b) {
  return a.map((s, i) => ({ hyp: s.hyp + b[i].hyp, ref: s.ref + b[i].ref, match: s.match + b[i].match }));
}

export function emptyStats() {
  return Array.from({ length: MAX_ORDER }, () => ({ hyp: 0, ref: 0, match: 0 }));
}

/**
 * The score, 0 to 100, from summed counts. The precision and the recall are each averaged over the orders first and
 * the F-score is taken once from the two averages (Popovic 2015, and sacrebleu). An order with no n-grams on a side
 * is left out of both averages, as sacrebleu does with its default settings.
 */
export function chrfScore(stats) {
  const b2 = BETA * BETA;
  let precisionSum = 0;
  let recallSum = 0;
  let used = 0;
  for (const { hyp, ref, match } of stats) {
    if (hyp === 0 || ref === 0) continue;
    used += 1;
    precisionSum += match / hyp;
    recallSum += match / ref;
  }
  if (used === 0) return 0;
  const precision = precisionSum / used;
  const recall = recallSum / used;
  const denominator = b2 * precision + recall;
  return denominator === 0 ? 0 : (100 * (1 + b2) * precision * recall) / denominator;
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
