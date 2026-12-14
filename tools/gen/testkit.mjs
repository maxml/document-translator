// Helpers of the generator specs. The specs run from the repository root (see tools/jest.config.cjs).
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

export const repoRoot = process.cwd();
export const MARKER = ['TODO(', 'placeholder)'].join('');

export function git(dir, ...args) {
  const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd: dir,
    encoding: 'utf8',
  });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
  return res.stdout;
}

/** Runs `node tools/gen/<script>` of this repository against another root. */
export function gen(script, root, ...args) {
  const res = spawnSync('node', [join(repoRoot, 'tools/gen', script), '--root', root, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  return { status: res.status, out: res.stdout, err: res.stderr };
}

export function write(dir, path, text) {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

export function read(dir, path) {
  return readFileSync(join(dir, path), 'utf8');
}

/** A temporary directory that is a committed git repository holding `files` (path -> text). */
export function tmpRepo(files = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gen-spec-'));
  git(dir, 'init', '-q');
  for (const [path, text] of Object.entries(files)) write(dir, path, text);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'base');
  return dir;
}

export function cleanup(dir) {
  rmSync(dir, { recursive: true, force: true });
}

/** A temporary committed copy of the working files of this repository that the generators read. */
export function copyOfRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'gen-copy-'));
  const list = git(
    repoRoot,
    'ls-files',
    '-z',
    '-co',
    '--exclude-standard',
    '--',
    'apps',
    'packages',
    'docs',
    'tools/gen',
    'PROMPTS.md',
    'DECISIONS.md',
    'package.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
  );
  // A sample path registry names paths outside the folders above, and generation checks that they exist.
  const named = [];
  for (const path of list.split('\0').filter(Boolean)) {
    if (!/^docs\/sample-paths\/[^/]+\.json$/.test(path)) continue;
    try {
      const parsed = JSON.parse(readFileSync(join(repoRoot, path), 'utf8'));
      for (const entry of Array.isArray(parsed.paths) ? parsed.paths : []) {
        if (typeof entry === 'string' && entry !== '' && !entry.startsWith('/') && !entry.includes('..')) {
          named.push(entry);
        }
      }
    } catch {
      // A registry that cannot be read names nothing; generation reports it.
    }
  }
  const extra = named.length
    ? git(repoRoot, 'ls-files', '-z', '-co', '--exclude-standard', '--', ...named)
    : '';
  // Module files and the committed barrels are other tickets' state; the specs add their own.
  const own = (path) => !path.endsWith('.module.ts') && !path.includes('/generated/');
  const all = [...new Set([...list.split('\0'), ...extra.split('\0')])];
  for (const path of all.filter(Boolean).filter(own)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    try {
      copyFileSync(join(repoRoot, path), join(dir, path));
    } catch {
      // A path that is listed but gone from the working tree is left out.
    }
  }
  git(dir, 'init', '-q');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

/**
 * A copy of the repository files the generators read, without the application folders and without
 * .env.example (their state belongs to other tickets), after one full generation, committed.
 */
export function generatedCopy() {
  const dir = copyOfRepo();
  const res = gen('all.mjs', dir);
  if (res.status !== 0) throw new Error(`generation of the copy failed: ${res.err}`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'generated');
  return dir;
}

/** Sorted paths that differ from the last commit, untracked files included, one per file. */
export function changedPaths(dir) {
  return git(dir, 'status', '--porcelain', '-uall')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.slice(3))
    .sort();
}
