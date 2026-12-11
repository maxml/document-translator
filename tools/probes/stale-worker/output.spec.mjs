import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const run = readFileSync(new URL('./output/run-output.txt', import.meta.url), 'utf8');
const parts = readFileSync(new URL('./output/parts-output.txt', import.meta.url), 'utf8');
const runLines = run.split('\n');
const partLines = parts.split('\n');

function value(source, key) {
  const prefix = `${key}: `;
  const line = source.split('\n').find((l) => l.startsWith(prefix));
  if (line === undefined) {
    throw new Error(`missing row: ${key}`);
  }
  return line.slice(prefix.length).trimEnd();
}

function row(name) {
  const found = partLines.filter((l) => l.startsWith(name));
  assert.equal(found.length, 1, `expected one line starting with ${name}`);
  return found[0];
}

describe('stale-worker probe output', () => {
  it('the run ended without a failure line', () => {
    assert.ok(runLines.includes('### result: probe exited 0'));
    assert.equal(runLines.some((l) => l.startsWith('FAILED:')), false);
  });

  it('fence on is green, fence off is red, and the verdict says so', () => {
    const on = JSON.parse(value(run, 'fence on'));
    const off = JSON.parse(value(run, 'fence off'));
    assert.equal(Number(on.red), 0);
    assert.ok(Number(on.pass) > 0);
    assert.ok(Number(off.red) > 0);
    assert.equal(value(run, 'verdict'), 'fence on is green and fence off is red');
  });

  it('no RED line sits inside the fence on section', () => {
    const start = runLines.indexOf('### fence on (check=on lock=on count=on)');
    const end = runLines.findIndex((l) => l.startsWith('fence on:'));
    assert.ok(start >= 0, 'fence on header is missing');
    assert.ok(end > start, 'fence on summary line is missing after the header');
    const reds = runLines.slice(start, end).filter((l) => l.startsWith('  RED'));
    assert.deepEqual(reds, []);
  });

  it('rows R1 to R4 are red as expected and R5 is green as expected', () => {
    assert.equal(partLines.filter((l) => l.startsWith('row R')).length, 5);
    for (const name of ['row R1', 'row R2', 'row R3', 'row R4']) {
      assert.ok(row(name).includes('| red |'), `${name} is not red`);
      assert.ok(row(name).includes('as expected'), `${name} is not as expected`);
    }
    assert.ok(row('row R5').includes('green (second fence)'));
    assert.ok(row('row R5').includes('as expected'));
  });

  it('the prelude is clean and the row totals are four red and one green', () => {
    assert.equal(Number(JSON.parse(value(parts, 'prelude')).red), 0);
    assert.equal(Number(value(parts, 'rows with at least one red assertion')), 4);
    assert.equal(Number(value(parts, 'rows green')), 1);
  });

  it('R3 shows the refusal without stale_attempt', () => {
    const red = partLines.filter((l) => l.trimStart().startsWith('RED') && l.includes('complete_not_applied'));
    assert.ok(red.length > 0, 'no RED line names complete_not_applied');
  });
});
