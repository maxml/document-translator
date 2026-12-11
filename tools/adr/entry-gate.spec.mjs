import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { TOOLS_DIR, FIXTURE_DENY_LIST, TERMS, gateEnv, makeTree, cleanupTrees, runTool } from './testkit.mjs';

after(() => {
  cleanupTrees();
});

function run(tree, args, env = gateEnv) {
  return runTool('entry-gate.mjs', ['--json', ...args], { cwd: tree, env });
}

function allOutput(result) {
  return `${result.stdout}\n${result.stderr}`.toLowerCase();
}

function assertNoTerm(result) {
  const output = allOutput(result);
  const terms = [TERMS.path, TERMS.name, TERMS.regexy, TERMS.commented];
  for (const term of terms) {
    assert.equal(output.includes(term.toLowerCase()), false, 'output must not repeat a deny-list term');
  }
}

function assertRefused(result) {
  assert.equal(result.code, 1);
  assert.notEqual(result.json, null);
  assert.equal(result.json.ok, false);
}

function assertPasses(result) {
  assert.equal(result.code, 0);
  assert.notEqual(result.json, null);
  assert.equal(result.json.ok, true);
  assert.deepEqual(result.json.findings, []);
}

describe('with a fixture deny list that holds a comment line and a blank line', () => {
  it('a clean tree passes', () => {
    const tree = makeTree({
      'docs/a.md': 'nothing here\n',
      'docs/b.md': 'first\n\n\nlast\n',
    });
    assertPasses(run(tree, ['docs']));
  });

  it('a file with a listed path is refused by rule machine-path', () => {
    const tree = makeTree({
      'docs/a.md': `first line\nwork happens in ${TERMS.path} today\nlast line\n`,
    });
    const result = run(tree, ['docs']);
    assertRefused(result);
    assert.deepEqual(result.json.findings, [{ file: 'docs/a.md', line: 2, rule: 'machine-path' }]);
    assertNoTerm(result);
  });

  it('a listed name in another letter case is refused by rule private-name', () => {
    const upper = makeTree({
      'docs/a.md': `one\ntwo\nsee ${TERMS.name.toUpperCase()} for details\n`,
    });
    const upperResult = run(upper, ['docs']);
    assertRefused(upperResult);
    assert.deepEqual(upperResult.json.findings, [{ file: 'docs/a.md', line: 3, rule: 'private-name' }]);
    assertNoTerm(upperResult);

    const mixed = makeTree({
      'docs/a.md': 'one\ntwo\nsee ZzFixture-Codename for details\n',
    });
    const mixedResult = run(mixed, ['docs']);
    assertRefused(mixedResult);
    assert.deepEqual(mixedResult.json.findings, [{ file: 'docs/a.md', line: 3, rule: 'private-name' }]);
    assertNoTerm(mixedResult);
  });

  it('the terms match literally', () => {
    const listed = makeTree({ 'docs/a.md': `value ${TERMS.regexy} here\n` });
    const listedResult = run(listed, ['docs']);
    assertRefused(listedResult);
    assert.deepEqual(listedResult.json.findings, [{ file: 'docs/a.md', line: 1, rule: 'private-name' }]);

    const lookalike = makeTree({ 'docs/a.md': 'value zzXfixxterm1 here\n' });
    assertPasses(run(lookalike, ['docs']));
  });

  it('a comment line and a blank line of the list are not terms', () => {
    const commented = makeTree({ 'docs/a.md': `note ${TERMS.commented} here\n` });
    assertPasses(run(commented, ['docs']));

    const ordinary = makeTree({ 'docs/a.md': 'plain\n\n\n\nordinary text\n\nmore text\n' });
    assertPasses(run(ordinary, ['docs']));
  });

  it('a path inside a container is no finding', () => {
    const tree = makeTree({ 'docs/a.md': '/home/node/app\n/root/.cache\n/home/runner/work\n' });
    assertPasses(run(tree, ['docs']));
  });

  it('every finding of a file is reported', () => {
    const lines = [`${TERMS.path} at the start`, 'filler', 'filler', `the ${TERMS.name} here`, 'filler', `${TERMS.name} again`];
    const tree = makeTree({ 'docs/a.md': lines.join('\n') + '\n' });
    const result = run(tree, ['docs']);
    assertRefused(result);
    const sorted = [...result.json.findings].sort((a, b) => a.line - b.line);
    assert.deepEqual(sorted, [
      { file: 'docs/a.md', line: 1, rule: 'machine-path' },
      { file: 'docs/a.md', line: 4, rule: 'private-name' },
      { file: 'docs/a.md', line: 6, rule: 'private-name' },
    ]);
    assertNoTerm(result);
  });

  it('a line with two kinds of term yields one finding per rule', () => {
    const tree = makeTree({ 'docs/a.md': `ok\n${TERMS.path} and ${TERMS.name}\n` });
    const result = run(tree, ['docs']);
    assertRefused(result);
    const sorted = [...result.json.findings].sort((a, b) => a.rule.localeCompare(b.rule));
    assert.deepEqual(sorted, [
      { file: 'docs/a.md', line: 2, rule: 'machine-path' },
      { file: 'docs/a.md', line: 2, rule: 'private-name' },
    ]);
    assertNoTerm(result);
  });

  it('a tree with node_modules is refused by rule generated-output', () => {
    const tree = makeTree({
      'pkg/node_modules/dep/index.js': 'module.exports = 1;\n',
      'pkg/readme.md': 'harmless\n',
    });
    const result = run(tree, ['pkg']);
    assertRefused(result);
    assert.ok(result.json.findings.some((f) => f.rule === 'generated-output' && f.file.startsWith('pkg/node_modules')));
    assert.equal(result.json.findings.some((f) => f.file === 'pkg/readme.md'), false);
  });

  for (const name of ['dist', 'build', '.cache', '__pycache__']) {
    it(`a tree with ${name} is refused by rule generated-output`, () => {
      const tree = makeTree({ [`tree/${name}/x.txt`]: 'harmless\n' });
      const result = run(tree, ['tree']);
      assertRefused(result);
      assert.ok(result.json.findings.some((f) => f.rule === 'generated-output' && f.file.startsWith(`tree/${name}`)));
    });
  }

  it('output names the file and line and never a term', () => {
    const tree = makeTree({ 'docs/a.md': `one\nsee ${TERMS.name} here\nthree\n` });
    const result = runTool('entry-gate.mjs', ['docs'], { cwd: tree, env: gateEnv });
    assert.equal(result.code, 1);
    assertNoTerm(result);
    assert.ok(result.stdout.includes('docs/a.md'));
    assert.ok(result.stdout.includes(':2'));
  });

  it('a directory argument is walked and several paths are judged together', () => {
    const tree = makeTree({
      'one/y.md': 'clean\n',
      'two/deep/x.md': `${TERMS.name} first\n`,
    });
    const result = run(tree, ['one', 'two']);
    assertRefused(result);
    assert.deepEqual(result.json.findings, [{ file: 'two/deep/x.md', line: 1, rule: 'private-name' }]);
    assertNoTerm(result);
  });

  it('the gate leaves the files unchanged', () => {
    const tree = makeTree({ 'docs/a.md': `keep\n${TERMS.name}\nthis\n` });
    const file = path.join(tree, 'docs', 'a.md');
    const before = fs.readFileSync(file);
    const result = run(tree, ['docs']);
    assertRefused(result);
    const afterRun = fs.readFileSync(file);
    assert.ok(before.length > 0);
    assert.ok(before.equals(afterRun));
  });
});

describe('when the gate cannot judge', () => {
  function contentTree() {
    return makeTree({ 'docs/a.md': `see ${TERMS.name} here\n` });
  }

  function assertCannotJudge(result) {
    assert.equal(result.code, 2);
    assert.notEqual(result.json, null);
    assert.equal(result.json.ok, false);
    assert.equal(typeof result.json.error, 'string');
    assert.ok(result.json.error.length > 0);
    if (result.json.findings !== undefined) assert.deepEqual(result.json.findings, []);
    assertNoTerm(result);
  }

  it('fails without ENTRY_DENY_LIST', () => {
    const result = runTool('entry-gate.mjs', ['--json', 'docs'], { cwd: contentTree(), env: {} });
    assertCannotJudge(result);
    assert.equal(result.stdout.includes('"ok":true'), false);
    assert.equal(result.stdout.includes('"ok": true'), false);
  });

  it('fails when the list file does not exist', () => {
    const tree = contentTree();
    const env = { ENTRY_DENY_LIST: path.join(tree, 'missing-list.txt') };
    assertCannotJudge(run(tree, ['docs'], env));
  });

  it('fails when the list holds only a comment line and blank lines', () => {
    const listTree = makeTree({ 'list.txt': '# only a comment\n\n\n' });
    const env = { ENTRY_DENY_LIST: path.join(listTree, 'list.txt') };
    assertCannotJudge(run(contentTree(), ['docs'], env));
  });

  it('fails when a path argument does not exist', () => {
    assertCannotJudge(run(contentTree(), ['no-such-dir']));
  });

  it('fails when there is no path argument', () => {
    assertCannotJudge(run(contentTree(), []));
  });
});
