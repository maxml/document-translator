import { cleanupTrees, makeTree, runTool } from './testkit.mjs';
import { validRecord, recordFile, adrRepo, probeFiles } from './records-fixture.mjs';
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

const RECORD = recordFile('0001');
const SECOND = recordFile('0002', 'use-beta');

function run(records = { [RECORD]: validRecord() }, probes = ['alpha'], extra = {}) {
  const cwd = adrRepo({ records, probes, extra });
  return runTool('check.mjs', ['--json'], { cwd });
}

function partsOf(result) {
  return result.json.findings.map(({ part }) => part).sort();
}

function assertBaseline() {
  const result = run();
  assert.equal(result.code, 0);
  assert.equal(result.json.ok, true);
  assert.deepEqual(result.json.findings, []);
  assert.deepEqual(result.json.records, [
    { file: RECORD, number: '0001', status: 'accepted' },
  ]);
}

function assertFailure(result, parts, detail) {
  assert.equal(result.code, 1);
  assert.equal(result.json.ok, false);
  assert.deepEqual(partsOf(result), parts);
  for (const part of parts) {
    const finding = result.json.findings.find(
      (candidate) => candidate.record === RECORD && candidate.part === part,
    );
    assert.ok(finding);
    if (detail) {
      assert.ok(finding.detail.toLowerCase().includes(detail.toLowerCase()));
    }
  }
}

after(() => cleanupTrees());

describe('each missing part fails with its own message', () => {
  it('a valid record passes', () => {
    assertBaseline();
  });

  const cases = [
    { name: 'missing Not tested section', opts: { sections: { 'Not tested': null } }, parts: ['section'], detail: 'not tested' },
    { name: 'empty Not tested body', opts: { sections: { 'Not tested': '' } }, parts: ['not-tested'] },
    { name: 'missing Known differences section', opts: { sections: { 'Known differences not measured': null } }, parts: ['section'], detail: 'known differences not measured' },
    { name: 'Known differences without an id', opts: { sections: { 'Known differences not measured': '- none' } }, parts: ['known-differences'] },
    { name: 'missing Questions section', opts: { sections: { 'Questions asked and results': null } }, parts: ['section'] },
    { name: 'Questions table without data rows', opts: { sections: { 'Questions asked and results': '| Question | Option | Result |\n| --- | --- | --- |' } }, parts: ['questions'] },
    { name: 'Questions row with an empty cell', opts: { sections: { 'Questions asked and results': '| Question | Option | Result |\n| --- | --- | --- |\n| Q1 text | alpha | |' } }, parts: ['questions'] },
    { name: 'missing Reproduce section', opts: { sections: { Reproduce: null } }, parts: ['section'], detail: 'reproduce' },
    { name: 'Reproduce without a probe path', opts: { sections: { Reproduce: 'Run it somehow.' } }, parts: ['reproduce'] },
    { name: 'missing Context section', opts: { sections: { 'Context and problem statement': null } }, parts: ['section'] },
    { name: 'fewer than two explained rejected options', opts: { sections: { 'Pros and cons of the options': '### alpha\n- Good, x.\n\n### beta\n- Rejected because: beta needs a second service.' } }, parts: ['rejected-options'] },
    { name: 'blank rejected reason', opts: { sections: { 'Pros and cons of the options': '### alpha\n- Good, x.\n\n### beta\n- Rejected because: beta needs a second service.\n\n### gamma\n- Rejected because:' } }, parts: ['rejected-options'] },
    { name: 'Consequences without a bad consequence', opts: { sections: { Consequences: '- Good, alpha keeps restart rows exact.' } }, parts: ['bad-consequence'] },
    { name: 'version without a registry read date', opts: { sections: { 'Context and problem statement': 'The candidate alpha 1.2.3 is compared with beta.' } }, parts: ['registry-date'], detail: '1.2.3' },
    { name: 'registry read date on another line', opts: { sections: { 'Context and problem statement': 'The candidate alpha 1.2.3 is compared with beta.\nregistry read 2026-12-10' } }, parts: ['registry-date'] },
    { name: 'missing measured rows for subsection', opts: { sections: { 'Measured rows for the choice': null } }, parts: ['decision-rows-for'] },
    { name: 'empty measured rows for subsection', opts: { sections: { 'Measured rows for the choice': '' } }, parts: ['decision-rows-for'] },
    { name: 'missing measured rows against subsection', opts: { sections: { 'Measured rows against the choice': null } }, parts: ['decision-rows-against'] },
    { name: 'empty measured rows against subsection', opts: { sections: { 'Measured rows against the choice': '' } }, parts: ['decision-rows-against'] },
    { name: 'difference D2 lacks exposure', opts: { sections: { 'Known differences not measured': '- D1: beta ships a dashboard.\n- D2: beta has a second client.' } }, parts: ['decision-exposure'], detail: 'D2' },
    { name: 'exposure lacks a ticket', opts: { sections: { 'Exposure to differences not measured': '- D1: exposed (yes)' } }, parts: ['decision-exposure'], detail: 'D1' },
    { name: 'missing exposure subsection', opts: { sections: { 'Exposure to differences not measured': null } }, parts: ['decision-exposure'], detail: 'D1' },
    { name: 'missing confidence', opts: { front: { confidence: null } }, parts: ['header'], detail: 'confidence' },
    { name: 'invalid status', opts: { front: { status: 'maybe' } }, parts: ['header'], detail: 'status' },
    { name: 'invalid date', opts: { front: { date: '11/12/2026' } }, parts: ['header'], detail: 'date' },
    { name: 'empty deciders', opts: { front: { deciders: '' } }, parts: ['header'], detail: 'deciders' },
  ];
  for (const { name, opts, parts, detail } of cases) {
    it(name, () => {
      assertBaseline();
      const result = run({ [RECORD]: validRecord(opts) });
      assertFailure(result, parts, detail);
    });
  }
});

describe('probe files are required and must be usable', () => {
  const cases = [
    { name: 'missing probe directory', probes: [], extra: {}, parts: ['probe-output', 'probe-run-sh'] },
    { name: 'missing run.sh', probes: [], extra: { 'tools/probes/alpha/output/result.txt': 'row\n' }, parts: ['probe-run-sh'] },
    { name: 'missing probe output', probes: [], extra: { 'tools/probes/alpha/run.sh': '#!/bin/sh\n' }, parts: ['probe-output'] },
    { name: 'empty probe output', probes: ['alpha'], extra: { 'tools/probes/alpha/output/result.txt': '' }, parts: ['probe-output'] },
  ];
  for (const { name, probes, extra, parts } of cases) {
    it(name, () => {
      assertBaseline();
      const result = run(undefined, probes, extra);
      assertFailure(result, parts, 'alpha');
    });
  }
});

describe('a probe directory shared by two records under Reproduce fails', () => {
  it('reports the shared probe and accepts distinct probes', () => {
    const baseline = run({
      [RECORD]: validRecord(),
      [SECOND]: validRecord({ title: 'Use beta', probe: 'beta' }),
    }, ['alpha', 'beta']);
    assert.equal(baseline.code, 0);
    assert.equal(baseline.json.ok, true);
    assert.deepEqual(baseline.json.findings, []);
    assert.equal(baseline.json.records.length, 2);
    const result = run({
      [RECORD]: validRecord(),
      [SECOND]: validRecord({ title: 'Use beta', probe: 'alpha' }),
    }, ['alpha']);
    assert.equal(result.code, 1);
    assert.equal(result.json.ok, false);
    const parts = partsOf(result);
    assert.ok(parts.length >= 1);
    assert.ok(parts.every((part) => part === 'probe-shared'));
    for (const finding of result.json.findings) {
      assert.ok(finding.detail.toLowerCase().includes('alpha'));
      assert.ok([RECORD, SECOND].includes(finding.record));
    }
  });
});

describe('a badly named file fails', () => {
  for (const file of ['notes.md', '5-short.md']) {
    it(file, () => {
      assertBaseline();
      const result = run(undefined, ['alpha', 'gamma'], {
        [`docs/adr/${file}`]: validRecord({ probe: 'gamma' }),
      });
      assert.equal(result.code, 1);
      assert.equal(result.json.ok, false);
      assert.deepEqual(partsOf(result), ['filename']);
      assert.equal(result.json.findings.length, 1);
      assert.equal(result.json.findings[0].record, file);
      assert.equal(result.json.findings[0].part, 'filename');
    });
  }
});

it('a record with status proposed is listed with its status', () => {
  assertBaseline();
  const result = run({
    [RECORD]: validRecord(),
    '0003-second.md': validRecord({
      title: 'Second',
      probe: 'beta',
      front: { status: 'proposed' },
    }),
  }, ['alpha', 'beta']);
  assert.equal(result.code, 0);
  assert.equal(result.json.ok, true);
  assert.deepEqual(result.json.findings, []);
  assert.deepEqual(result.json.records, [
    { file: RECORD, number: '0001', status: 'accepted' },
    { file: '0003-second.md', number: '0003', status: 'proposed' },
  ]);
});

it('the template and the readme are not checked as records', () => {
  assertBaseline();
  const result = run(undefined, ['alpha'], {
    'docs/adr/README.md': '# Index\n',
  });
  assert.equal(result.code, 0);
  assert.equal(result.json.ok, true);
  assert.deepEqual(result.json.findings, []);
  assert.deepEqual(result.json.records, [
    { file: RECORD, number: '0001', status: 'accepted' },
  ]);
});

it('no docs/adr directory means the checker cannot judge', () => {
  assertBaseline();
  const cwd = makeTree({});
  const result = runTool('check.mjs', ['--json'], { cwd });
  assert.equal(result.code, 2);
  assert.equal(result.json.ok, false);
  assert.equal(typeof result.json.error, 'string');
  assert.ok(result.json.error.trim().length > 0);
});
