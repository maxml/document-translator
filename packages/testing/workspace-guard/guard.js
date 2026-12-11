'use strict';
// Runtime invariant for jest runs. THE GUARANTEE is an outcome check: no write survives the run,
// from any process (a child process, a numeric-flag open, fs.promises, an afterAll included).
//   1. outcome (global-setup.js / global-teardown.js): a snapshot of the workspace before and after
//      the run, `git status --porcelain` (untracked files individually, ignored excluded) plus a
//      content hash of every tracked and untracked non-ignored file, must be identical; a
//      difference fails the run naming the paths. This is the guarantee.
//   2. early signal (setup-after-env.js): every test file's fs write calls made in the test's own
//      process (sync, callback, promises) are watched by patching fs; a write to a path inside the
//      workspace that git does not ignore fails that test file in afterAll, naming the path, even
//      when the writer removes the file again. It is NOT a guarantee: a child process, a numeric
//      open flag or a captured fs reference are invisible to it.
// Documented limit (K-V3-2): a write that the writer itself removes before the run ends leaves no
// outcome difference; from a child process it is not detected (the early signal sees in-process
// writers only).
// The only exclusion is the TMPDIR this run was given (exact directory), when it is inside the
// workspace; scratch trees come from os.tmpdir(). The workspace is the repository root two
// levels above packages/testing, or WORKSPACE_GUARD_ROOT (a planted run points it at a temp repo).
// A directory that is not inside a git work tree (a produced project that was never `git init`ed)
// has no workspace state to guard: the guard is off there, and only there.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

function workspaceRoot() {
  return process.env.WORKSPACE_GUARD_ROOT || path.join(__dirname, '../../..');
}

function git(root, args) {
  return spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' });
}

function isGitWorkTree(root) {
  const result = git(root, ['rev-parse', '--show-toplevel']);
  if (result.error) throw new Error(`workspace guard: cannot run git: ${result.error}`);
  if (result.status !== 0) return false;
  return fs.realpathSync(result.stdout.trim()) === fs.realpathSync(root);
}

function gitOrThrow(root, args) {
  const result = git(root, args);
  if (result.status !== 0) {
    throw new Error(
      `workspace guard: git ${args[0]} failed in ${root} (${result.status}): ${result.stderr || result.error}`,
    );
  }
  return result.stdout;
}

// The workspace-relative directory of the TMPDIR this run was given, when it sits inside the
// workspace; undefined otherwise. It is the ONLY exclusion (an exact directory, never a prefix).
function runTmpRel(root) {
  let rel;
  try {
    rel = path.relative(fs.realpathSync(root), fs.realpathSync(os.tmpdir()));
  } catch {
    return undefined;
  }
  if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
    return undefined;
  }
  return rel.split(path.sep).join('/');
}

const insideRunTmp = (rel, file) =>
  rel !== undefined && (file === rel || file.startsWith(rel + '/'));

function contentHash(abs) {
  let stat;
  try {
    stat = fs.lstatSync(abs);
  } catch {
    return 'missing';
  }
  if (stat.isSymbolicLink()) return `link:${fs.readlinkSync(abs)}`;
  if (stat.isDirectory()) return 'dir'; // a submodule or an empty directory git lists as a path
  return createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
}

// The workspace state, one line per fact: `status <XY> <path>` for every `git status --porcelain`
// entry (untracked files individually; ignored files excluded) and `hash <sha256> <path>` for the
// content of every tracked and untracked non-ignored file. A rewrite that keeps the same status
// letters, a file written and left behind, a deletion: each changes a line. Only the run's own
// TMPDIR is left out.
function snapshot(root) {
  const tmp = runTmpRel(root);
  const lines = [];
  const entries = gitOrThrow(root, [
    'status',
    '--porcelain=v1',
    '-z',
    '--untracked-files=all',
  ]).split('\0');
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry === '') continue;
    const code = entry.slice(0, 2);
    const file = entry.slice(3);
    if (/[RC]/.test(code)) i += 1; // the next entry is the rename/copy origin
    if (!insideRunTmp(tmp, file)) lines.push(`status ${code} ${file}`);
  }
  const files = gitOrThrow(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .split('\0')
    .filter((file) => file !== '' && !insideRunTmp(tmp, file));
  for (const file of new Set(files)) {
    lines.push(`hash ${contentHash(path.join(root, file))} ${file}`);
  }
  return lines.sort().join('\n') + '\n';
}

function assertUnchanged(root, before) {
  const after = snapshot(root);
  if (after === before) return;
  const was = new Set(before.split('\n'));
  const now = new Set(after.split('\n'));
  const added = [...now].filter((line) => line !== '' && !was.has(line));
  const removed = [...was].filter((line) => line !== '' && !now.has(line));
  const pathOf = (line) => line.replace(/^status .. /, '').replace(/^hash \S+ /, '');
  const paths = [...new Set([...added, ...removed].map(pathOf))].sort();
  throw new Error(
    'workspace guard: the test run changed the git workspace (git status or file content differs).\n' +
      `  paths: ${JSON.stringify(paths)}\n  appeared: ${JSON.stringify(added)}\n  gone: ${JSON.stringify(removed)}`,
  );
}

// ---- mid-run layer -------------------------------------------------------------------------

// fs functions that create or modify the path in argument 0 / 1 (destination).
const WRITERS = {
  writeFile: [0],
  appendFile: [0],
  mkdir: [0],
  mkdtemp: [0],
  copyFile: [1],
  cp: [1],
  rename: [1],
  symlink: [1],
  link: [1],
  truncate: [0],
  createWriteStream: [0],
};
const WRITE_FLAG = /[wa+]/;

const STATE = Symbol.for('document-translator.workspace-guard');

function install() {
  if (fs[STATE]) return fs[STATE];
  const state = { violations: [], ignoredCache: new Map(), root: undefined, active: undefined };
  fs[STATE] = state;

  const inside = (target) => {
    if (typeof target !== 'string' && !(target instanceof URL) && !Buffer.isBuffer(target)) {
      return undefined;
    }
    let abs;
    try {
      abs = path.resolve(
        target instanceof URL
          ? target.pathname
          : Buffer.isBuffer(target)
            ? target.toString()
            : target,
      );
    } catch {
      return undefined;
    }
    const root = state.root;
    if (!root || abs === root || !abs.startsWith(root + path.sep)) return undefined;
    return abs;
  };

  const ignored = (abs) => {
    const rel = path.relative(state.root, abs);
    // Only the first path segment decides for an untracked directory; ask git about the path.
    if (state.ignoredCache.has(rel)) return state.ignoredCache.get(rel);
    const verdict = git(state.root, ['check-ignore', '-q', '--no-index', rel]).status === 0;
    state.ignoredCache.set(rel, verdict);
    return verdict;
  };

  const record = (name, target) => {
    if (!state.active) return;
    const abs = inside(target);
    if (abs === undefined) return;
    // The TMPDIR this run was given is the one exclusion (jest's own cache lives there).
    if (
      insideRunTmp(runTmpRel(state.root), path.relative(state.root, abs).split(path.sep).join('/'))
    ) {
      return;
    }
    if (name === 'mkdir' && fs.existsSync(abs)) return; // `mkdir -p` of an existing directory
    if (ignored(abs)) return;
    state.violations.push(`${name} ${path.relative(state.root, abs)}`);
  };

  const wrap = (holder, name, args) => {
    const original = holder[name];
    if (typeof original !== 'function') return;
    holder[name] = function patched(...callArgs) {
      for (const index of args) record(name, callArgs[index]);
      return original.apply(this, callArgs);
    };
  };

  for (const [name, args] of Object.entries(WRITERS)) {
    wrap(fs, name, args);
    wrap(fs, `${name}Sync`, args);
    wrap(fs.promises, name, args);
  }
  // open/openSync with a write flag
  for (const name of ['open', 'openSync']) {
    const original = fs[name];
    fs[name] = function patched(target, flags, ...rest) {
      if (typeof flags === 'string' && WRITE_FLAG.test(flags)) record(name, target);
      return original.call(this, target, flags, ...rest);
    };
  }
  return state;
}

/** Called from setupFilesAfterEnv of every test file. */
function setupAfterEnv() {
  const root = workspaceRoot();
  if (!isGitWorkTree(root)) return;
  const state = install();
  state.root = fs.realpathSync(root);
  state.active = true;
  state.violations = [];
  global.afterAll(() => {
    state.active = false;
    const seen = [...new Set(state.violations)];
    state.violations = [];
    if (seen.length > 0) {
      throw new Error(
        `workspace guard: this test file wrote into the git workspace during the run: ${JSON.stringify(seen)}`,
      );
    }
  });
}

module.exports = { workspaceRoot, isGitWorkTree, snapshot, assertUnchanged, setupAfterEnv };
