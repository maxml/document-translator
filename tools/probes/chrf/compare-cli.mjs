// node compare-cli.mjs <pairs.json> <rows.json> <golden directory> <sacrebleu scores json> [implementation module]
// Prints one line per input and the largest difference; exits 1 when any difference is 0.001 or more.
// The implementation defaults to tools/eval/chrf.mjs; the fifth argument names another module (the mutant).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compare, TOLERANCE } from './compare.mjs';

const [pairsFile, rowsFile, goldenDir, referenceFile, implFile] = process.argv.slice(2);
const impl = await import(implFile ? pathToFileURL(resolve(implFile)).href : '../../eval/chrf.mjs');
const pairs = JSON.parse(readFileSync(pairsFile, 'utf8'));
const rows = JSON.parse(readFileSync(rowsFile, 'utf8')).rows;
const golden = Object.fromEntries(rows.map((row) => [row.name, readFileSync(join(goldenDir, 'uk', row.name), 'utf8')]));
const reference = JSON.parse(readFileSync(referenceFile, 'utf8'));

const { results, largest, ok } = compare({ pairs, rows, golden, reference, impl });
console.log(`sacrebleu ${reference.sacrebleu_version}, signature ${reference.signature}`);
console.log(`implementation: ${implFile ? 'the first version of chrf.mjs (mutant)' : 'tools/eval/chrf.mjs'}`);
for (const result of results) {
  console.log(`${result.id}: ours ${result.ours.toFixed(4)} sacrebleu ${result.theirs.toFixed(4)} difference ${result.difference.toFixed(6)}`);
}
const over = results.filter((result) => !(result.difference < TOLERANCE)).length;
console.log(`inputs compared: ${results.length}`);
console.log(`inputs at or over the tolerance: ${over}`);
console.log(`largest difference: ${largest.toFixed(6)}`);
console.log(`tolerance: ${TOLERANCE}`);
console.log(ok ? 'agreement: every difference is under the tolerance' : 'agreement: FAILED, a difference is at or over the tolerance');
process.exitCode = ok ? 0 : 1;
