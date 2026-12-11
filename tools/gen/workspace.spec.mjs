import { test, expect } from '@jest/globals';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { changedPaths, cleanup, git, read, repoRoot, write } from './testkit.mjs';

// pnpm sits next to the node that runs the spec when the PATH of the runner does not hold it.
const pnpm = (args, cwd) => {
  const res = spawnSync('pnpm', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}`, CI: 'true' },
  });
  if (res.status !== 0) throw new Error(`pnpm ${args.join(' ')}: ${res.stdout}${res.stderr}`);
  return res.stdout;
};

// The sandbox of the test daemon has no pnpm; the run that really resolves the package needs it.
const hasPnpm =
  spawnSync('pnpm', ['--version'], {
    env: { ...process.env, PATH: `${dirname(process.execPath)}:${process.env.PATH}` },
  }).status === 0;
const resolves = hasPnpm ? test : test.skip;

test('the files that register projects name no package, and the workspace globs cover the package folders', () => {
  const globs = readFileSync(join(repoRoot, 'pnpm-workspace.yaml'), 'utf8');
  expect(globs).toContain("'packages/*'");
  expect(globs).toContain("'apps/*'");
  const rootFiles = [
    'nx.json',
    'tsconfig.json',
    'tsconfig.base.json',
    'jest.config.ts',
    'jest.preset.js',
  ];
  const names = [
    ...readdirSync(join(repoRoot, 'packages')).map((n) => `packages/${n}`),
    ...readdirSync(join(repoRoot, 'apps')).map((n) => `apps/${n}`),
  ];
  const mentions = [];
  for (const file of rootFiles) {
    const text = readFileSync(join(repoRoot, file), 'utf8');
    for (const name of names) if (text.includes(name)) mentions.push(`${file} names ${name}`);
  }
  expect(mentions).toEqual([]);
});

resolves(
  'adding a package changes no root file except the lock file',
  () => {
    const dir = mkdtempSync(join(tmpdir(), 'gen-workspace-'));
    try {
      const manifests = git(
        repoRoot,
        'ls-files',
        '-z',
        '-co',
        '--exclude-standard',
        '--',
        'package.json',
        'pnpm-workspace.yaml',
        'pnpm-lock.yaml',
        'apps/*/package.json',
        'packages/*/package.json',
      );
      for (const path of manifests.split('\0').filter(Boolean)) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        copyFileSync(join(repoRoot, path), join(dir, path));
      }
      git(dir, 'init', '-q');
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', 'base');

      const manifest = {
        name: '@document-translator/zz-new',
        version: '0.0.0',
        private: true,
        dependencies: { '@document-translator/logger': 'workspace:*' },
      };
      write(dir, 'packages/zz-new/package.json', `${JSON.stringify(manifest, null, 2)}\n`);
      pnpm(
        ['install', '--lockfile-only', '--offline', '--ignore-scripts', '--no-frozen-lockfile'],
        dir,
      );

      const outsideNewPackage = changedPaths(dir).filter(
        (path) => !path.startsWith('packages/zz-new/'),
      );
      expect(outsideNewPackage).toEqual(['pnpm-lock.yaml']);
      expect(read(dir, 'pnpm-lock.yaml')).toContain('packages/zz-new');
    } finally {
      cleanup(dir);
    }
  },
  120000,
);
