// Compares an implementation of chrF (the module of tools/eval/chrf.mjs, or the first version kept as the mutant)
// with the scores sacrebleu gave for the same inputs (reference.py). The function is pure: the caller passes the
// pairs, the saved rows, the golden references, the reference scores and the module to judge.

export const TOLERANCE = 0.001;

function nfc(text) {
  return text.normalize('NFC');
}

function corpus(impl, hypotheses, references) {
  let stats = impl.emptyStats();
  hypotheses.forEach((hypothesis, index) => {
    stats = impl.addStats(stats, impl.chrfStats(hypothesis, references[index]));
  });
  return impl.chrfScore(stats);
}

/**
 * pairs: [{ id, hypothesis, reference, decompose_hypothesis? }]
 * rows: [{ name, hypothesis }], golden: { [name]: reference }
 * reference: the JSON that reference.py printed.
 * impl: { chrf, chrfStats, chrfScore, addStats, emptyStats }
 * Returns one result per input, the largest absolute difference and whether every difference is under TOLERANCE.
 */
export function compare({ pairs, rows, golden, reference, impl }) {
  const results = [];
  const expected = new Map(reference.pairs.map((entry) => [entry.id, entry.sacrebleu]));
  const hypotheses = [];
  const references = [];
  for (const pair of pairs) {
    const hypothesis = pair.decompose_hypothesis ? pair.hypothesis.normalize('NFD') : pair.hypothesis;
    // The repository's implementation normalises to NFC itself; sacrebleu was given the NFC text.
    hypotheses.push(nfc(hypothesis));
    references.push(nfc(pair.reference));
    results.push({ id: pair.id, ours: impl.chrf(hypothesis, pair.reference), theirs: expected.get(pair.id) });
  }
  results.push({ id: 'corpus of the fixed pairs', ours: corpus(impl, hypotheses, references), theirs: reference.pairs_corpus });

  const goldenExpected = new Map(reference.golden_documents.map((entry) => [entry.id, entry.sacrebleu]));
  const goldenHypotheses = [];
  const goldenReferences = [];
  for (const row of rows) {
    goldenHypotheses.push(row.hypothesis);
    goldenReferences.push(golden[row.name]);
    results.push({ id: `golden ${row.name}`, ours: impl.chrf(row.hypothesis, golden[row.name]), theirs: goldenExpected.get(row.name) });
  }
  results.push({ id: 'corpus of the golden documents', ours: corpus(impl, goldenHypotheses, goldenReferences), theirs: reference.golden_corpus });

  let largest = 0;
  for (const result of results) {
    result.difference = Math.abs(result.ours - result.theirs);
    if (!(result.difference <= largest)) largest = result.difference;
  }
  return { results, largest, ok: results.every((result) => Number.isFinite(result.difference) && result.difference < TOLERANCE) };
}
