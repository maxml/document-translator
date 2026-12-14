import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as current from './chrf.mjs';
import * as firstVersion from '../probes/chrf/before-fix/chrf.mjs';
import { compare, TOLERANCE } from '../probes/chrf/compare.mjs';

const { chrf } = current;

// Run from the repository root, as the other specs under tools/ are.
const probe = join(process.cwd(), 'tools', 'probes', 'chrf');
const golden = join(process.cwd(), 'tools', 'eval', 'golden');
const rowsFile = join(process.cwd(), 'docs', 'evidence', 'quality', 'engine-alone-20261212', 'rows.json');

function inputs() {
  const pairs = JSON.parse(readFileSync(join(probe, 'pairs.json'), 'utf8'));
  const rows = JSON.parse(readFileSync(rowsFile, 'utf8')).rows;
  const references = Object.fromEntries(rows.map((row) => [row.name, readFileSync(join(golden, 'uk', row.name), 'utf8')]));
  const reference = JSON.parse(readFileSync(join(probe, 'output', 'sacrebleu-scores.json'), 'utf8'));
  return { pairs, rows, golden: references, reference };
}

describe('chrF against sacrebleu 2.6.0, to 0.001', () => {
  it('agrees with the committed sacrebleu scores of every fixed pair and of the saved golden rows', () => {
    const given = inputs();
    expect(given.reference.sacrebleu_version).toBe('2.6.0');
    expect(given.reference.pairs).toHaveLength(given.pairs.length);
    const outcome = compare({ ...given, impl: current });
    const worst = outcome.results.filter((result) => !(result.difference < TOLERANCE)).map((result) => `${result.id}: ${result.ours} against ${result.theirs}`);
    expect(worst).toEqual([]);
    expect(outcome.ok).toBe(true);
  });

  it('is not vacuous: the first version of the implementation, kept as the mutant, goes red on the same inputs', () => {
    const outcome = compare({ ...inputs(), impl: firstVersion });
    expect(outcome.ok).toBe(false);
    expect(outcome.largest).toBeGreaterThan(1);
    const red = outcome.results.filter((result) => !(result.difference < TOLERANCE)).map((result) => result.id);
    // The averaging of the F-score, the white space class and the corpus sums each turn at least one input red.
    expect(red).toEqual(expect.arrayContaining(['reference-prefix-of-hypothesis', 'ascii-separator-controls', 'byte-order-mark', 'corpus of the fixed pairs']));
  });

  // Values sacrebleu printed for these inputs (sentence_score, default CHRF()), written here as literals so that the
  // test does not read the same file the comparison reads.
  it.each([
    ['Читальна зала буде зачинена з 14 січня', 'Читальна зала буде зачинена з 14 по 18 січня 2027 року', 68.8055],
    ['abcdef', 'abcdefghijkl', 39.8903],
    ['abcdefghijkl', 'abcdef', 72.6365],
    ['aaaaaaaaaaaaaaaa', 'aaaaaaaa', 76.7488],
    ['Hello, world! How are you?', 'Hello world How are you', 64.8914],
  ])('scores %j against %j as sacrebleu does (%d)', (hypothesis, reference, expected) => {
    expect(Math.abs(chrf(hypothesis, reference) - expected)).toBeLessThan(TOLERANCE);
  });

  it('removes whitespace as Python does: the separator controls and the next line go, the byte order mark stays', () => {
    expect(chrf('один\u001cдва\u001dтри\u001eчотири\u001f', 'одиндватричотири')).toBe(100);
    expect(chrf('один\u0085два', 'одиндва')).toBe(100);
    expect(chrf('﻿один два', 'один два')).toBeLessThan(100);
  });
});
