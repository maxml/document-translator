// Review round 2 of the ADR tools: one failing test per defect the round 1 fixes moved.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gateEnv, makeTree, cleanupTrees, runTool } from './testkit.mjs';
import { validRecord, adrRepo } from './records-fixture.mjs';

after(cleanupTrees);

const FILE = '0001-fixture-title.md';
const check = (record) => runTool('check.mjs', ['--json'], { cwd: adrRepo({ records: { [FILE]: record } }) });
const ctx = (s) => validRecord({ sections: { 'Context and problem statement': s } });
const parts = (r) => r.json.findings.map((f) => f.part);

describe('R2 record checker: the round 1 fixes refuse what the ticket allows', () => {
  // Ticket, Context: "it may say that two options gave the same result on a named question".
  for (const s of [
    'On Q1 both options are equal: 3 of 3 runs passed for each.',
    'For question Q2 the results are identical for alpha and beta.',
    'Both options are similar on Q1 only; Q2 separates them.',
  ]) {
    it(`R2-1 a result scoped to one named question passes: ${JSON.stringify(s)}`, () => {
      const r = check(ctx(s));
      assert.equal(r.code, 0, `a scoped statement was refused: ${parts(r).join(',')}`);
    });
  }

  it('R2-4 an introductory sentence before the D-ids is not a difference without an id', () => {
    const r = check(validRecord({ sections: { 'Known differences not measured':
      'Differences no run measured:\n\n- D1: beta ships a dashboard and alpha does not.' } }));
    assert.equal(r.code, 0, `refused: ${parts(r).join(',')}`);
  });

  it('R2-5a a section number is not a version', () => {
    const r = check(ctx('See section 4.1 of the brief.'));
    assert.equal(r.code, 0, `refused: ${parts(r).join(',')}`);
  });
});

describe('R2 record checker: the round 1 fixes still let these through', () => {
  for (const s of ['None measured.', '- (none)', 'There are none.']) {
    it(`R2-3 measured rows against the choice that say nothing fail: ${JSON.stringify(s)}`, () => {
      const r = check(validRecord({ sections: { 'Measured rows against the choice': s } }));
      assert.equal(r.code, 1);
      assert.ok(parts(r).includes('decision-rows-against'));
    });
  }

  it('R2-5b a one-part version without a registry read date fails', () => {
    const r = check(ctx('We used PostgreSQL 17 for the queue.'));
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('registry-date'));
  });

  it('R2-6 a Rejected line under the chosen option does not make a second rejected option', () => {
    const r = check(validRecord({ sections: { 'Pros and cons of the options':
      '### alpha\n- Good, x\n- Rejected because: nothing, it is chosen.\n\n### beta\n- Rejected because: one.' } }));
    assert.equal(r.code, 1);
    assert.ok(parts(r).includes('rejected-options'));
  });
});

describe('R2 entry gate', () => {
  it('R2-7 a build cache directory (.nx) is refused as generated-output', () => {
    const dir = makeTree({ 'material/.nx/cache/terminalOutputs/1': 'x\n' });
    const r = runTool('entry-gate.mjs', ['--json', 'material'], { cwd: dir, env: gateEnv });
    assert.equal(r.code, 1, '.nx cache passed the gate');
    assert.deepEqual([...new Set(r.json.findings.map((f) => f.rule))], ['generated-output']);
  });
});
