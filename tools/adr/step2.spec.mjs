// Structure over wording: a decision rests on measured rows that point at rows of the results table,
// and the numbers a record quotes are compared with the committed output of the probe it names.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TOOLS_DIR, cleanupTrees, runTool } from './testkit.mjs';
import { validRecord, adrRepo } from './records-fixture.mjs';

after(cleanupTrees);

const FILE = '0001-fixture-title.md';
const TABLE = (rows) => ['| Question | Option | Result |', '| --- | --- | --- |', ...rows].join('\n');
const check = (record, extra = {}) => runTool('check.mjs', ['--json'], { cwd: adrRepo({ records: { [FILE]: record }, extra }) });
const parts = (r) => r.json.findings.map((f) => f.part);
const section = (name, body) => validRecord({ sections: { [name]: body } });

describe('the decision rests on measured rows that point at a row of the results table', () => {
  it('baseline: the fixture record passes', () => {
    assert.equal(check(validRecord()).code, 0);
  });

  it('rows that name only questions absent from the table fail as a decision without a deciding difference', () => {
    const r = check(section('Measured rows for the choice', '- Q9 alpha: 3 of 3 runs passed.'));
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('decision-difference'));
  });

  it('rows for the choice that name no question id fail', () => {
    const r = check(section('Measured rows for the choice', '- alpha is clearly the better option.'));
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('decision-rows-for'));
  });

  it('one row that points at the table is enough: rows against may name another question', () => {
    const r = check(section('Measured rows against the choice', '- Q9 alpha: 2 of 3 runs passed.'));
    assert.equal(r.code, 0);
  });

  it('rows against the choice that name no question id fail', () => {
    const r = check(section('Measured rows against the choice', '- alpha was slower in every run.'));
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('decision-rows-against'));
  });

  it('a table without question ids leaves nothing to point at', () => {
    const table = TABLE(['| does a killed worker return its item | alpha | 3 of 3 passed |']);
    const r = check(section('Questions asked and results', table));
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('decision-difference'));
  });

  it('a row that names a question of the table passes whatever else the section says', () => {
    const r = check(section('Measured rows for the choice', 'Where alpha is better:\n\n- Q1 alpha: 3 of 3 runs passed.'));
    assert.equal(r.code, 0);
  });
});

describe('check.mjs --compare-output compares the quoted numbers with the committed probe output', () => {
  const real = fs.readFileSync(path.join(TOOLS_DIR, 'fixtures', 'queue-heartbeat-run-output.txt'), 'utf8');
  const probeFiles = (text = real) => ({
    'tools/probes/queue-heartbeat/run.sh': '#!/bin/sh\nexit 0\n',
    'tools/probes/queue-heartbeat/output/run-output.txt': text,
  });
  const record = (result) => validRecord({
    probe: 'queue-heartbeat',
    sections: { 'Questions asked and results': ['| Question | Option | Result | Output |', '| --- | --- | --- | --- |',
      `| Q1 does a killed worker come back | alpha | ${result} | run-output.txt:deliveries; run-output.txt:seconds until delivered again |`].join('\n') },
  });
  const compare = (result, extra = probeFiles(), args = ['--compare-output', '0001']) =>
    runTool('check.mjs', ['--json', ...args], { cwd: adrRepo({ records: { [FILE]: record(result) }, probes: [], extra }) });

  it('the numbers of the real committed output are found: no difference', () => {
    const r = compare('delivered again after 9.5 seconds, 1 delivery');
    assert.equal(r.code, 0, JSON.stringify(r.json));
    assert.equal(r.json.ok, true);
  });

  it('a record accepts the file name as well as the number', () => {
    assert.equal(compare('9.5 seconds', probeFiles(), ['--compare-output', FILE]).code, 0);
  });

  it('a number that differs from the output fails and names the row', () => {
    const r = compare('delivered again after 9.6 seconds, 1 delivery');
    assert.equal(r.code, 1);
    const finding = r.json.findings.find((f) => f.part === 'compare-output');
    assert.ok(finding, JSON.stringify(r.json));
    assert.match(finding.detail, /row 1/);
    assert.match(finding.detail, /9\.6/);
  });

  it('a number that the output does not hold at all fails', () => {
    const r = compare('42 seconds');
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('compare-output'));
  });

  it('the same number written with a trailing zero is the same number', () => {
    assert.equal(compare('9.50 seconds').code, 0);
  });

  it('a part of a version string in the output is not a number', () => {
    const r = compare('12.41 seconds');
    assert.equal(r.code, 1);
  });

  it('a record whose probe has no committed output fails', () => {
    const r = compare('9.5 seconds', { 'tools/probes/queue-heartbeat/run.sh': '#!/bin/sh\nexit 0\n' });
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('compare-output'));
  });

  it('a record that does not exist is a finding', () => {
    const r = compare('9.5 seconds', probeFiles(), ['--compare-output', '0042']);
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('record-missing'));
  });

  it('the option without a record compares every record', () => {
    assert.equal(compare('9.5 seconds', probeFiles(), ['--compare-output']).code, 0);
    const r = compare('9.7 seconds', probeFiles(), ['--compare-output']);
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('compare-output'));
  });

  it('a record that quotes no number has nothing to differ', () => {
    assert.equal(compare('it came back', probeFiles()).code, 0);
  });
});
