import { test, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A8: check:product "exits 0 after finding no remote ... outside the declared ones". The product check
// calls `git remote -v` and discards the answer, so a remote that points at another source is never seen.
// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = join(repoRoot, 'tools/workspace/product.mjs');

const files = {
  '.gitmodules': `[submodule "vendor/pdf-engine"]
\tpath = vendor/pdf-engine
\turl = https://example.com/engine.git
[submodule "tools/archify"]
\tpath = tools/archify
\turl = https://example.com/archify.git
`,
  'package.json': JSON.stringify({ name: 'fixture', private: true }),
  'pnpm-lock.yaml': "lockfileVersion: '9.0'\npackages:\n  zod@4.0.0: {}\n",
  'apps/api/package.json': JSON.stringify({ name: 'api', dependencies: { zod: '^4.0.0' } }),
  'apps/api/src/index.ts': 'export const x = 1;\n',
};

function git(dir, ...args) {
  const res = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
}

function withRepo(remotes, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'product-remotes-'));
  try {
    git(dir, 'init', '-q');
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'fixture');
    for (const [name, url] of Object.entries(remotes)) git(dir, 'remote', 'add', name, url);
    const res = spawnSync(process.execPath, [script, '--root', dir], { encoding: 'utf8' });
    return fn({ ...res, text: `${res.stdout}${res.stderr}` });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the fixture with no remote passes', () => {
  withRepo({}, (res) => {
    expect(res.text).toContain('all rules hold');
    expect(res.status).toBe(0);
  });
});

test('a second remote that points at another source fails and is named', () => {
  withRepo({
    origin: 'https://example.com/document-translator.git',
    upstream: 'https://example.com/someone/workspace-source.git',
  }, (res) => {
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('workspace-source');
  });
});
