// Review round 1 of the ADR tools: one failing test per finding.
// Each test states the property at the tool's command line, the only door material passes through.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TERMS, gateEnv, makeTree, cleanupTrees, runTool, git, gitInit, commitAll, writeFiles } from './testkit.mjs';
import { validRecord, adrRepo } from './records-fixture.mjs';

after(cleanupTrees);

const FILE = '0001-fixture-title.md';
const noTerm = (r) => !`${r.stdout}${r.stderr}`.toLowerCase().includes(TERMS.name.toLowerCase())
  && !`${r.stdout}${r.stderr}`.toLowerCase().includes(TERMS.path.toLowerCase());
const gate = (cwd, args) => runTool('entry-gate.mjs', ['--json', ...args], { cwd, env: gateEnv });

function repo() {
  const dir = makeTree({});
  gitInit(dir);
  git(dir, 'config', 'user.name', 'fixture');
  git(dir, 'config', 'user.email', 'fixture@example.invalid');
  return dir;
}

describe('R1 entry gate, tree mode: nothing that holds a term enters with exit 0', () => {
  it('F1a a path argument that is a symlink to a tree with a listed path is not passed as clean', () => {
    const dir = makeTree({ 'real/a.md': `see ${TERMS.path}/x\n` });
    fs.symlinkSync('real', path.join(dir, 'material'));
    const r = gate(dir, ['material']);
    assert.notEqual(r.code, 0, 'the gate judged nothing behind the symlink and reported no findings');
    assert.ok(noTerm(r));
  });

  it('F1b a symlink inside the tree whose target is a listed machine path is refused', () => {
    // git stores the link target as the blob, so the path enters the repository.
    const dir = makeTree({ 'material/a.md': 'clean\n' });
    fs.symlinkSync(`${TERMS.path}/secret`, path.join(dir, 'material', 'link'));
    const r = gate(dir, ['material']);
    assert.notEqual(r.code, 0, 'a link target holding a listed path passed');
    assert.ok(noTerm(r));
  });

  it('F3a a file whose name holds a private name and whose content is clean is not passed', () => {
    const dir = makeTree({ [`material/${TERMS.name}-notes/a.md`]: 'clean\n' });
    const r = gate(dir, ['material']);
    assert.notEqual(r.code, 0, 'a path holding a private name passed');
    assert.ok(noTerm(r));
  });

  it('F5 a UTF-16 file that holds a listed path is not passed', () => {
    const dir = makeTree({});
    writeFiles(dir, { 'material/a.txt': Buffer.from(`see ${TERMS.path}/x\n`, 'utf16le') });
    const r = gate(dir, ['material']);
    assert.notEqual(r.code, 0, 'a UTF-16 encoded listed path passed');
  });

  it('F8 pin (green): a finding whose path holds a term is never printed, the gate cannot judge instead', () => {
    const dir = makeTree({ [`material/${TERMS.name}.md`]: `see ${TERMS.path}/x\n` });
    const text = runTool('entry-gate.mjs', ['material'], { cwd: dir, env: gateEnv });
    const json = gate(dir, ['material']);
    for (const r of [text, json]) {
      assert.equal(r.code, 2);
      assert.ok(noTerm(r), 'a deny-list term was printed through a file path');
    }
  });

  for (const name of ['.venv', 'venv', '.next', 'coverage', '.pytest_cache', '.turbo']) {
    it(`F6 the generated directory ${name} is refused as generated-output`, () => {
      const dir = makeTree({ [`material/${name}/f.txt`]: 'x\n' });
      const r = gate(dir, ['material']);
      assert.equal(r.code, 1, `${name} passed the gate`);
      assert.deepEqual(r.json.findings.map((f) => f.rule), ['generated-output']);
    });
  }
});

describe('R1 entry gate, history mode: every line ever added in any commit is judged', () => {
  it('F2 a line added only in a merge commit is refused', () => {
    const dir = repo();
    writeFiles(dir, { 'f.txt': 'base\n' });
    commitAll(dir, 'base');
    git(dir, 'checkout', '-q', '-b', 'side');
    writeFiles(dir, { 'f.txt': 'side\n' });
    commitAll(dir, 'side');
    git(dir, 'checkout', '-q', 'main');
    writeFiles(dir, { 'f.txt': 'main\n' });
    commitAll(dir, 'main');
    spawnMergeIgnoringConflict(dir);
    writeFiles(dir, { 'f.txt': `resolved ${TERMS.name}\n` });
    git(dir, 'add', 'f.txt');
    git(dir, 'commit', '-q', '-m', 'merge');
    assert.equal(git(dir, 'show', 'HEAD:f.txt').trim(), `resolved ${TERMS.name}`);
    const r = gate(dir, ['--history']);
    assert.equal(r.code, 1, 'the merge resolution line was never judged');
    assert.ok(noTerm(r));
  });

  it('F4a a commit message that holds a private name is refused', () => {
    const dir = repo();
    writeFiles(dir, { 'a.txt': 'clean\n' });
    commitAll(dir, `notes from ${TERMS.name}`);
    const r = gate(dir, ['--history']);
    assert.notEqual(r.code, 0, 'a commit message enters the public history unjudged');
    assert.ok(noTerm(r));
  });

  it('F4b an annotated tag message that holds a listed path is refused', () => {
    const dir = repo();
    writeFiles(dir, { 'a.txt': 'clean\n' });
    commitAll(dir, 'clean');
    git(dir, 'tag', '-a', 'v1', '-m', `built in ${TERMS.path}`);
    const r = gate(dir, ['--history']);
    assert.notEqual(r.code, 0, 'a tag message enters the public history unjudged');
  });

  it('F3b a file name in history that holds a private name is refused', () => {
    const dir = repo();
    writeFiles(dir, { [`${TERMS.name}.md`]: 'clean\n' });
    commitAll(dir, 'clean');
    const r = gate(dir, ['--history']);
    assert.notEqual(r.code, 0, 'a path holding a private name passed history mode');
    assert.ok(noTerm(r));
  });

  it('F7 the text output of history mode names the commit of each finding', () => {
    const dir = repo();
    writeFiles(dir, { 'a.txt': `${TERMS.name}\n` });
    const sha = commitAll(dir, 'add');
    writeFiles(dir, { 'a.txt': 'clean\n' });
    commitAll(dir, 'remove');
    const r = runTool('entry-gate.mjs', ['--history'], { cwd: dir, env: gateEnv });
    assert.equal(r.code, 1);
    assert.ok(r.stdout.includes(sha.slice(0, 7)), 'a line number without its commit cannot be located');
  });
});

function spawnMergeIgnoringConflict(dir) {
  try {
    git(dir, 'merge', '-q', 'side');
  } catch {
    // the conflict is expected; it is resolved by hand in the test
  }
}

describe('R1 record checker', () => {
  const check = (record) => runTool('check.mjs', ['--json'], { cwd: adrRepo({ records: { [FILE]: record } }) });
  const checkText = (record) => runTool('check.mjs', [], { cwd: adrRepo({ records: { [FILE]: record } }) });
  const ctx = (s) => validRecord({ sections: { 'Context and problem statement': s } });

  for (const status of ['proposed', 'rejected', 'superseded']) {
    it(`C1 a record with status ${status} is not listed as accepted`, () => {
      const r = checkText(validRecord({ front: { status } }));
      assert.ok(!/^0001 accepted /m.test(r.stdout), `the listing says accepted for a ${status} record: ${r.stdout}`);
    });
  }

  for (const sentence of [
    'The options are essentially equivalent.',
    'The options are *equivalent*.',
    'The options are equivalent.',
    'alpha and beta are interchangeable.',
    'The alternatives are equivalent.',
    'Neither option has an advantage.',
    'No single difference decides.',
  ]) {
    it(`C2 a general claim is refused: ${JSON.stringify(sentence)}`, () => {
      const r = check(ctx(sentence));
      assert.equal(r.code, 1, 'the general claim passed the checker');
      assert.ok(r.json.findings.some((f) => f.part === 'wording'));
    });
  }

  it('C3 a decision whose measured rows against the choice are "None." fails', () => {
    const r = check(validRecord({ sections: { 'Measured rows against the choice': 'None.' } }));
    assert.equal(r.code, 1);
    assert.ok(r.json.findings.some((f) => f.part === 'decision-rows-against'));
  });

  it('C4 a known difference listed without an id still needs its exposure line, or fails', () => {
    const r = check(validRecord({ sections: {
      'Known differences not measured': '- D1: beta ships a dashboard and alpha does not.\n- gamma retries differently and no run measured it.',
    } }));
    assert.equal(r.code, 1, 'an unnumbered difference escaped the exposure rule');
  });

  it('C5 two "Rejected because:" lines under one option do not count as two rejected options', () => {
    const r = check(validRecord({ sections: {
      'Pros and cons of the options': '### alpha\n- Good, x\n\n### beta\n- Rejected because: one.\n- Rejected because: two.',
    } }));
    assert.equal(r.code, 1);
    assert.ok(r.json.findings.some((f) => f.part === 'rejected-options'));
  });

  it('C6 a two-part version without a registry read date fails', () => {
    const r = check(ctx('We compared alpha 12.41 with beta.'));
    assert.equal(r.code, 1);
    assert.ok(r.json.findings.some((f) => f.part === 'registry-date'));
  });

  it('C7 an impossible registry read date fails', () => {
    const r = check(ctx('alpha 1.2.3 (registry read 9999-99-99) is compared.'));
    assert.equal(r.code, 1);
    assert.ok(r.json.findings.some((f) => f.part === 'registry-date'));
  });
});
