import { test, expect, describe } from '@jest/globals';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkDockerfiles, listDockerfiles } from './dockerfiles.mjs';

// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();

// A copy of the real Dockerfiles in a scratch directory, so a test can break one and look at the verdict.
function withCopy(fn) {
  const root = mkdtempSync(join(tmpdir(), 'dockerfiles-'));
  try {
    for (const { rel } of listDockerfiles(repoRoot)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      cpSync(join(repoRoot, rel), join(root, rel));
    }
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function edit(root, rel, change) {
  const file = join(root, rel);
  writeFileSync(file, change(readFileSync(file, 'utf8')));
}

const messages = (root) => checkDockerfiles(root).map((p) => `${p.subject}: ${p.message}`);

describe('workspace Dockerfiles share one dependency stage', () => {
  test('the repository passes and covers all six images', () => {
    expect(listDockerfiles(repoRoot).map((f) => f.rel)).toEqual([
      'apps/admin/Dockerfile',
      'apps/api/Dockerfile',
      'apps/web/Dockerfile',
      'apps/worker/Dockerfile',
      'packages/db/Dockerfile',
      'packages/storage/Dockerfile',
    ]);
    expect(checkDockerfiles(repoRoot)).toEqual([]);
  });

  test('a change to the shared stage in one file is reported', () => {
    withCopy((root) => {
      edit(root, 'apps/web/Dockerfile', (t) => t.replace('RUN pnpm fetch\n# END', 'RUN pnpm fetch --prod\n# END'));
      // Two true findings about the one edited file, and none about the five untouched files.
      expect(messages(root)).toEqual([
        'apps/web/Dockerfile: the shared stage must run `pnpm fetch`',
        'apps/web/Dockerfile: shared dependency stage differs from the one in the other Dockerfiles',
      ]);
    });
  });

  test('a stage that differs only in a harmless line is reported as differing, and as nothing else', () => {
    withCopy((root) => {
      edit(root, 'apps/web/Dockerfile', (t) => t.replace('RUN corepack enable\n', 'RUN corepack enable\nENV CI=1\n'));
      expect(messages(root)).toEqual([
        'apps/web/Dockerfile: shared dependency stage differs from the one in the other Dockerfiles',
      ]);
    });
  });

  test('a file that drops the shared stage is reported', () => {
    withCopy((root) => {
      edit(root, 'apps/api/Dockerfile', (t) => t.replace(/# BEGIN SHARED[\s\S]*# END SHARED DEPS STAGE\n/, ''));
      expect(messages(root).join('\n')).toContain('apps/api/Dockerfile: shared dependency stage missing');
    });
  });

  test('a whole-tree copy before the dependencies are fetched is reported', () => {
    withCopy((root) => {
      edit(root, 'apps/worker/Dockerfile', (t) => t.replace('WORKDIR /repo\nCOPY package.json', 'WORKDIR /repo\nCOPY . .\nCOPY package.json'));
      const found = messages(root).join('\n');
      expect(found).toContain('apps/worker/Dockerfile: copies the whole tree before dependencies are fetched: COPY . .');
    });
  });

  test('a whole-tree copy is caught in every spelling', () => {
    for (const spelling of ['COPY ./ ./', 'COPY --chown=1:1 . /repo', 'COPY * ./']) {
      withCopy((root) => {
        edit(root, 'packages/db/Dockerfile', (t) => t.replace('AS deps\n', `AS deps\n${spelling}\n`));
        expect(messages(root).join('\n')).toContain('copies the whole tree before dependencies are fetched');
      });
    }
  });

  test('the shared stage may copy only the dependency-deciding files, and must copy all of them', () => {
    withCopy((root) => {
      for (const rel of listDockerfiles(repoRoot).map((f) => f.rel)) {
        edit(root, rel, (t) => t.replace('COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./', 'COPY package.json pnpm-lock.yaml pnpm-workspace.yaml nx.json ./'));
      }
      expect(messages(root).join('\n')).toContain('copies more than the dependency-deciding files: nx.json');
    });
    withCopy((root) => {
      for (const rel of listDockerfiles(repoRoot).map((f) => f.rel)) {
        edit(root, rel, (t) => t.replace('COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./', 'COPY pnpm-lock.yaml pnpm-workspace.yaml ./'));
      }
      expect(messages(root).join('\n')).toContain('the shared stage must copy package.json');
    });
  });

  test('all six identical but without pnpm fetch is still reported', () => {
    withCopy((root) => {
      for (const rel of listDockerfiles(repoRoot).map((f) => f.rel)) {
        edit(root, rel, (t) => t.replace('RUN pnpm fetch\n', ''));
      }
      expect(messages(root).join('\n')).toContain('the shared stage must run `pnpm fetch`');
    });
  });

  test('an install that needs the network, or that does not continue from the shared stage, is reported', () => {
    withCopy((root) => {
      edit(root, 'apps/admin/Dockerfile', (t) => t.replace('pnpm install --offline --frozen-lockfile', 'pnpm install --frozen-lockfile'));
      expect(messages(root).join('\n')).toContain('apps/admin/Dockerfile: install must use --offline');
    });
    withCopy((root) => {
      edit(root, 'packages/storage/Dockerfile', (t) => t.replace('FROM deps AS builder', 'FROM node:24-alpine AS builder'));
      expect(messages(root).join('\n')).toContain('packages/storage/Dockerfile: the builder stage must start FROM deps');
    });
  });
});
