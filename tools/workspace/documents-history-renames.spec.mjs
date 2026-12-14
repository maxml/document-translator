import { test, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A8: `--history` "finds the same for every path ever added under the two directories". A file that enters
// docs/ by a rename is a path added under docs/, but `git log --diff-filter=A` with git's default rename
// detection lists it as R, so the history check never sees it.
// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = join(repoRoot, 'tools/workspace/check.mjs');

function git(dir, ...args) {
  const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
}

function write(dir, name, text) {
  mkdirSync(dirname(join(dir, name)), { recursive: true });
  writeFileSync(join(dir, name), text);
}

test('--history finds a document that entered docs/ by a rename and was later deleted', () => {
  const dir = mkdtempSync(join(tmpdir(), 'documents-renames-'));
  try {
    git(dir, 'init', '-q');
    write(dir, 'docs/backlog/DT-001-x.md', '---\nid: DT-001\nowns: [README.md]\n---\n');
    write(dir, 'notes/guide.md', 'A document that came with the generated workspace.\nIt has several lines.\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'one');
    git(dir, 'mv', 'notes/guide.md', 'docs/guide.md');
    git(dir, 'commit', '-q', '-m', 'two');
    git(dir, 'rm', '-q', 'docs/guide.md');
    git(dir, 'commit', '-q', '-m', 'three');
    const res = spawnSync(process.execPath, [script, '--documents', '--history', '--root', dir], { encoding: 'utf8' });
    expect(`${res.stdout}${res.stderr}`).toContain('docs/guide.md');
    expect(res.status).not.toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
