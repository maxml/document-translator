// The history mode judges what becomes public: the refs named on the command line (default HEAD) and their names.
// A path that holds a term is named in the output with the term masked.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TERMS, gateEnv, makeTree, cleanupTrees, runTool, git, gitInit, commitAll, writeFiles } from './testkit.mjs';

after(cleanupTrees);

const MASK = '***';
const all = (r) => `${r.stdout}${r.stderr}`.toLowerCase();
const noTerm = (r) => !all(r).includes(TERMS.name.toLowerCase()) && !all(r).includes(TERMS.path.toLowerCase());
const history = (cwd, ...args) => runTool('entry-gate.mjs', ['--json', '--history', ...args], { cwd, env: gateEnv });

function repo() {
  const dir = makeTree({});
  gitInit(dir);
  writeFiles(dir, { 'a.txt': 'clean\n' });
  commitAll(dir, 'base');
  return dir;
}

describe('history mode scope: only the named refs and their names are judged', () => {
  it('a term in the name of an unnamed local branch is not judged and not reported', () => {
    const dir = repo();
    git(dir, 'branch', `${TERMS.name}-side`);
    const r = history(dir);
    assert.equal(r.code, 0);
    assert.ok(noTerm(r));
  });

  it('a term in a commit on an unnamed local branch is not judged', () => {
    const dir = repo();
    git(dir, 'checkout', '-q', '-b', 'side');
    writeFiles(dir, { 'b.txt': `${TERMS.name}\n` });
    commitAll(dir, 'side');
    git(dir, 'checkout', '-q', 'main');
    assert.equal(history(dir).code, 0);
  });

  it('the same commit is judged when its branch is named', () => {
    const dir = repo();
    git(dir, 'checkout', '-q', '-b', 'side');
    writeFiles(dir, { 'b.txt': `${TERMS.name}\n` });
    commitAll(dir, 'side');
    git(dir, 'checkout', '-q', 'main');
    const r = history(dir, '--ref=side');
    assert.equal(r.code, 1);
    assert.ok(noTerm(r));
  });

  it('a term in the name of a named ref is refused', () => {
    const dir = repo();
    git(dir, 'branch', `${TERMS.name}-side`);
    const r = history(dir, `--ref=${TERMS.name}-side`);
    assert.equal(r.code, 1);
    assert.ok(noTerm(r));
  });

  it('a named ref that does not resolve cannot be judged', () => {
    const r = history(repo(), '--ref=no-such-ref');
    assert.equal(r.code, 2);
  });

  it('a named ref that starts with a dash cannot be judged', () => {
    const r = history(repo(), '--ref=--all');
    assert.equal(r.code, 2);
  });
});

describe('a path that holds a term is named with the term masked', () => {
  it('text output holds the masked path and never the term', () => {
    const dir = makeTree({ [`material/${TERMS.name}-notes/a.md`]: 'clean\n' });
    const r = runTool('entry-gate.mjs', ['material'], { cwd: dir, env: gateEnv });
    assert.equal(r.code, 2);
    assert.ok(all(r).includes(`material/${MASK}-notes/a.md`), `masked path missing: ${all(r)}`);
    assert.ok(noTerm(r));
  });

  it('json output holds the masked path and never the term', () => {
    const dir = makeTree({ [`material/${TERMS.name}-notes/a.md`]: 'clean\n' });
    const r = runTool('entry-gate.mjs', ['--json', 'material'], { cwd: dir, env: gateEnv });
    assert.equal(r.code, 2);
    assert.ok(all(r).includes(`material/${MASK}-notes/a.md`));
    assert.ok(noTerm(r));
  });

  it('in history mode a file name that holds a term is named masked', () => {
    const dir = makeTree({});
    gitInit(dir);
    writeFiles(dir, { [`${TERMS.name}-notes.md`]: 'clean\n' });
    commitAll(dir, 'add');
    const r = history(dir);
    assert.equal(r.code, 2);
    assert.ok(all(r).includes(`${MASK}-notes.md`));
    assert.ok(noTerm(r));
  });
});
