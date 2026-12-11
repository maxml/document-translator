import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { TERMS, gateEnv, makeTree, cleanupTrees, runTool, git, gitInit, commitAll, writeFiles } from './testkit.mjs';

after(cleanupTrees);

async function newRepo(files) {
  const dir = makeTree({});
  await gitInit(dir);
  await writeFiles(dir, files);
  const sha = await commitAll(dir, 'initial');
  return { dir, sha };
}

describe('with a fixture deny list that holds a comment line and a blank line', () => {
  it('a clean history passes', async () => {
    const { dir } = await newRepo({ 'a.txt': 'harmless one\n' });
    await writeFiles(dir, { 'b.txt': 'harmless two\n' });
    await commitAll(dir, 'add another harmless file');
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 0);
    assert.equal(result.json.ok, true);
    assert.deepEqual(result.json.findings, []);
  });

  it('a line that was added and later removed is refused', async () => {
    const dir = makeTree({});
    await gitInit(dir);
    await writeFiles(dir, { 'docs/a.md': `first\nsecond\n${TERMS.name}\nfourth\nfifth\n` });
    const firstSha = await commitAll(dir, 'add private-name line');
    await writeFiles(dir, { 'docs/a.md': 'first\nsecond\nthird\nfourth\nfifth\n' });
    await commitAll(dir, 'remove private-name line');
    const baseline = await runTool('entry-gate.mjs', ['--json', 'docs'], { cwd: dir, env: gateEnv });
    assert.equal(baseline.code, 0);
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 1);
    assert.equal(result.json.ok, false);
    assert.equal(result.json.findings.length, 1);
    const [finding] = result.json.findings;
    assert.deepEqual({ file: finding.file, line: finding.line, rule: finding.rule }, {
      file: 'docs/a.md', line: 3, rule: 'private-name',
    });
    assert.ok(firstSha.startsWith(finding.commit));
    assert.ok(`${result.stdout}${result.stderr}`.toLowerCase().includes(TERMS.name.toLowerCase()) === false);
  });

  it('the case of the term does not matter in history', async () => {
    const { dir } = await newRepo({ 'a.txt': `${TERMS.name.toUpperCase()}\n` });
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 1);
    assert.equal(result.json.ok, false);
    assert.equal(result.json.findings.length, 1);
    assert.equal(result.json.findings[0].rule, 'private-name');
    assert.ok(dir && result.json.findings[0].commit);
  });

  it('a path term is a machine-path in history', async () => {
    const dir = makeTree({});
    await gitInit(dir);
    await writeFiles(dir, { 'a.txt': `${TERMS.path}\n` });
    const firstSha = await commitAll(dir, 'add machine path');
    await writeFiles(dir, { 'a.txt': 'harmless\n' });
    await commitAll(dir, 'remove machine path');
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 1);
    assert.equal(result.json.findings.length, 1);
    const [finding] = result.json.findings;
    assert.equal(finding.rule, 'machine-path');
    assert.equal(finding.file, 'a.txt');
    assert.equal(finding.line, 1);
    assert.ok(firstSha.startsWith(finding.commit));
  });

  it('context lines are not added lines', async () => {
    const dir = makeTree({});
    await gitInit(dir);
    const lines = Array.from({ length: 10 }, (_, index) => index === 4 ? TERMS.name : `line-${index + 1}`);
    await writeFiles(dir, { 'a.txt': `${lines.join('\n')}\n` });
    const firstSha = await commitAll(dir, 'add term in context');
    lines[5] = 'changed-line-6';
    await writeFiles(dir, { 'a.txt': `${lines.join('\n')}\n` });
    await commitAll(dir, 'change a neighboring line');
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 1);
    assert.equal(result.json.findings.length, 1);
    const [finding] = result.json.findings;
    assert.equal(finding.rule, 'private-name');
    assert.equal(finding.line, 5);
    assert.ok(firstSha.startsWith(finding.commit));
  });

  // Adjusted in review round 2 to the conductor's scope decision: the branch is judged because it is named.
  it('a term on another branch is refused when that branch is named', async () => {
    const { dir } = await newRepo({ 'a.txt': 'harmless\n' });
    await git(dir, 'checkout', '-b', 'side');
    await writeFiles(dir, { 'b.txt': `${TERMS.name}\n` });
    const sideSha = await commitAll(dir, 'add term on side');
    await git(dir, 'checkout', 'main');
    const result = await runTool('entry-gate.mjs', ['--json', '--history', '--ref=main', '--ref=side'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 1);
    assert.equal(result.json.findings.length, 1);
    assert.equal(result.json.findings[0].rule, 'private-name');
    assert.ok(sideSha.startsWith(result.json.findings[0].commit));
  });

  it('generated output added in any commit is refused', async () => {
    const dir = makeTree({});
    await gitInit(dir);
    await writeFiles(dir, { 'pkg/node_modules/dep/index.js': 'harmless\n' });
    await commitAll(dir, 'add generated output');
    await writeFiles(dir, { 'pkg/node_modules/dep/index.js': null });
    await commitAll(dir, 'remove generated output');
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 1);
    assert.equal(result.json.findings.length, 1);
    assert.equal(result.json.findings[0].rule, 'generated-output');
    assert.equal(result.json.findings[0].file, 'pkg/node_modules/dep/index.js');
    assert.equal(result.json.findings[0].line, null);
  });

  it('a harmless history with a mid-history rewrite of the same line passes', async () => {
    const { dir } = await newRepo({ 'a.txt': 'one\n' });
    await writeFiles(dir, { 'a.txt': 'two\n' });
    await commitAll(dir, 'rewrite harmless line');
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 0);
    assert.equal(result.json.ok, true);
    assert.deepEqual(result.json.findings, []);
  });

  it('two terms on two commits yield two findings', async () => {
    const dir = makeTree({});
    await gitInit(dir);
    await writeFiles(dir, { 'a.txt': `${TERMS.name}\n` });
    const firstSha = await commitAll(dir, 'add private name');
    await writeFiles(dir, { 'b.txt': `harmless\n${TERMS.path}\n` });
    const secondSha = await commitAll(dir, 'add machine path');
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 1);
    const found = [...result.json.findings].sort((a, b) => a.file.localeCompare(b.file));
    assert.deepEqual(found.map(({ file, line, rule }) => ({ file, line, rule })), [
      { file: 'a.txt', line: 1, rule: 'private-name' },
      { file: 'b.txt', line: 2, rule: 'machine-path' },
    ]);
    assert.ok(firstSha.startsWith(found[0].commit));
    assert.ok(secondSha.startsWith(found[1].commit));
    assert.notEqual(found[0].commit, found[1].commit);
  });
});

describe('history mode when the gate cannot judge', () => {
  it('no deny list', async () => {
    const { dir } = await newRepo({ 'a.txt': `${TERMS.name}\n` });
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir });
    assert.equal(result.code, 2);
    assert.equal(result.json.ok, false);
    assert.ok(typeof result.json.error === 'string' && result.json.error.length > 0);
    assert.ok(result.json.findings === undefined || result.json.findings.length === 0);
  });

  it('a shallow clone is refused', async () => {
    const sourceDir = makeTree({});
    await gitInit(sourceDir);
    await writeFiles(sourceDir, { 'a.txt': `${TERMS.name}\n` });
    const sourceSha = await commitAll(sourceDir, 'add term');
    await writeFiles(sourceDir, { 'a.txt': null });
    await commitAll(sourceDir, 'remove term');
    const parent = makeTree({});
    const shallowDir = path.join(parent, 'clone');
    await git(parent, 'clone', '-q', '--depth', '1', `file://${sourceDir}`, shallowDir);
    assert.equal((await git(shallowDir, 'rev-parse', '--is-shallow-repository')).trim(), 'true');
    const shallow = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: shallowDir, env: gateEnv });
    assert.equal(shallow.code, 2);
    assert.equal(shallow.json.ok, false);
    assert.ok(typeof shallow.json.error === 'string' && shallow.json.error.length > 0);
    assert.ok(shallow.json.findings === undefined || shallow.json.findings.length === 0);
    const fullDir = path.join(parent, 'full-clone');
    await git(parent, 'clone', '-q', `file://${sourceDir}`, fullDir);
    const full = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: fullDir, env: gateEnv });
    assert.equal(full.code, 1);
    assert.equal(full.json.ok, false);
    assert.equal(full.json.findings.length, 1);
    assert.ok(sourceSha.startsWith(full.json.findings[0].commit));
  });

  it('history mode needs a git repository', async () => {
    const dir = makeTree({});
    const result = await runTool('entry-gate.mjs', ['--json', '--history'], { cwd: dir, env: gateEnv });
    assert.equal(result.code, 2);
    assert.equal(result.json.ok, false);
    assert.ok(typeof result.json.error === 'string' && result.json.error.length > 0);
    assert.ok(result.json.findings === undefined || result.json.findings.length === 0);
  });
});
