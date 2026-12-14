import { test, expect, describe } from '@jest/globals';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkDockerfiles, listAllDockerfiles, listDockerfiles, modeOpensToAll } from './dockerfiles.mjs';

// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();

// A copy of the real Dockerfiles in a scratch directory, so a test can break one and look at the verdict.
function withCopy(fn) {
  const root = mkdtempSync(join(tmpdir(), 'dockerfiles-'));
  try {
    for (const { rel } of listAllDockerfiles(repoRoot)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      cpSync(join(repoRoot, rel), join(root, rel));
    }
    cpSync(join(repoRoot, '.gitmodules'), join(root, '.gitmodules'));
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
      edit(root, 'apps/worker/Dockerfile', (t) => t.replace('WORKDIR /repo\nCOPY --chmod=a+rX package.json', 'WORKDIR /repo\nCOPY --chmod=a+rX . .\nCOPY --chmod=a+rX package.json'));
      const found = messages(root).join('\n');
      expect(found).toContain('apps/worker/Dockerfile: copies the whole tree before dependencies are fetched: COPY --chmod=a+rX . .');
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
        edit(root, rel, (t) => t.replace('COPY --chmod=a+rX package.json pnpm-lock.yaml pnpm-workspace.yaml ./', 'COPY --chmod=a+rX package.json pnpm-lock.yaml pnpm-workspace.yaml nx.json ./'));
      }
      expect(messages(root).join('\n')).toContain('copies more than the dependency-deciding files: nx.json');
    });
    withCopy((root) => {
      for (const rel of listDockerfiles(repoRoot).map((f) => f.rel)) {
        edit(root, rel, (t) => t.replace('COPY --chmod=a+rX package.json pnpm-lock.yaml pnpm-workspace.yaml ./', 'COPY --chmod=a+rX pnpm-lock.yaml pnpm-workspace.yaml ./'));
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

// A clone made under a umask of 077 has directories 700 and files 600. A COPY from the build context keeps those modes
// unless it normalises them, and the unprivileged runtime user then cannot read its own program.
describe('every copy from the build context gives modes that every user can read', () => {
  const contextCopy = (line) => /^\s*(COPY|ADD)\s/i.test(line) && !/--from=/i.test(line);

  test('the walk finds every Dockerfile of the repository, and the repository passes', () => {
    expect(listAllDockerfiles(repoRoot).map((f) => f.rel)).toEqual([
      'apps/admin/Dockerfile',
      'apps/api/Dockerfile',
      'apps/web/Dockerfile',
      'apps/worker/Dockerfile',
      'compose/postgres/Dockerfile',
      'packages/db/Dockerfile',
      'packages/storage/Dockerfile',
      'services/engine-stand-in/Dockerfile',
      'services/pdf-engine/Dockerfile',
      'services/translate-engine/Dockerfile',
      'tools/probes/parser-isolation/Dockerfile',
    ]);
    expect(checkDockerfiles(repoRoot)).toEqual([]);
  });

  test('in every Dockerfile, each copy from the build context without --chmod is reported', () => {
    const files = listAllDockerfiles(repoRoot).filter(({ text }) => text.split('\n').some(contextCopy));
    expect(files.length).toBeGreaterThan(0);
    for (const { rel, text } of files) {
      const lines = text.split('\n');
      lines.forEach((line, i) => {
        if (!contextCopy(line)) return;
        withCopy((root) => {
          const changed = [...lines];
          changed[i] = line.replace(/\s--chmod=\S+/i, '');
          edit(root, rel, () => changed.join('\n'));
          expect(messages(root).join('\n')).toContain(`${rel}: copies from the build context without --chmod`);
        });
      });
    }
  });

  test('a mode that leaves the files unreadable or the directories closed to other users is reported', () => {
    for (const mode of ['0644', '600', 'u+rX', 'a+r', 'a+X', 'ug+rX', 'a+rX,o-r', 'o=r']) {
      withCopy((root) => {
        edit(root, 'packages/db/Dockerfile', (t) => t.replace('COPY --chmod=a+rX . .', `COPY --chmod=${mode} . .`));
        expect(messages(root).join('\n')).toContain(`packages/db/Dockerfile: --chmod=${mode} does not let every user read`);
      });
    }
  });

  test('modes that open the files to every user are accepted', () => {
    for (const mode of ['a+rX', '+rX', 'go+rX', 'ugo+rx', 'a=rX', 'u+w,a+rX', '0755', '755', '0555']) expect(modeOpensToAll(mode)).toBe(true);
    for (const mode of ['0644', '0750', 'a+rX,a-x', 'u=rwx', 'bogus']) expect(modeOpensToAll(mode)).toBe(false);
  });

  test('a symbolic mode without a frontend that applies it is reported', () => {
    withCopy((root) => {
      edit(root, 'apps/api/Dockerfile', (t) => t.replace('# syntax=docker/dockerfile:1.14\n', '# syntax=docker/dockerfile:1.7\n'));
      edit(root, 'services/engine-stand-in/Dockerfile', (t) => t.replace('# syntax=docker/dockerfile:1.14\n', ''));
      const found = messages(root);
      expect(found.filter((m) => m.includes('a symbolic --chmod needs'))).toEqual([
        'apps/api/Dockerfile: a symbolic --chmod needs "# syntax=docker/dockerfile:1.14" or newer on the first line; an older frontend ignores it',
        'services/engine-stand-in/Dockerfile: a symbolic --chmod needs "# syntax=docker/dockerfile:1.14" or newer on the first line; an older frontend ignores it',
      ]);
    });
  });

  test('a new Dockerfile anywhere outside the submodules is checked, a copy split over lines included', () => {
    withCopy((root) => {
      mkdirSync(join(root, 'services/new-thing'), { recursive: true });
      writeFileSync(join(root, 'services/new-thing/Dockerfile'), 'FROM alpine\nCOPY \\\n  run.sh /run.sh\nCOPY --from=alpine /etc/hosts /hosts\n');
      const submodule = /path\s*=\s*(\S+)/.exec(readFileSync(join(root, '.gitmodules'), 'utf8'))[1];
      mkdirSync(join(root, submodule), { recursive: true });
      writeFileSync(join(root, submodule, 'Dockerfile'), 'FROM alpine\nCOPY . .\n');
      expect(messages(root)).toEqual([
        'services/new-thing/Dockerfile: copies from the build context without --chmod, so the image keeps the checkout\'s modes: COPY run.sh /run.sh',
      ]);
    });
  });
});
