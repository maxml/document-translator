import { test, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = join(repoRoot, 'tools/workspace/check.mjs');

// A minimal workspace that passes: a lock file with the four resolved versions, the api and one package
// on jest with a transformer that does not type-check, and a web application on vitest.
function baseFiles() {
  return {
    'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n",
    'package.json': JSON.stringify({ name: 'fixture', private: true, devDependencies: { typescript: '~6.0.3' } }),
    'pnpm-lock.yaml': [
      "lockfileVersion: '9.0'",
      'importers:',
      '  .:',
      '    devDependencies:',
      '      typescript:',
      '        specifier: ~6.0.3',
      '        version: 6.0.3',
      '  apps/api:',
      '    dependencies:',
      '      prisma:',
      '        specifier: ^7.10.1',
      '        version: 7.10.1(typescript@6.0.3)',
      "      '@nestjs/core':",
      '        specifier: ^12.6.3',
      '        version: 12.6.3(rxjs@7.8.2)',
      '  apps/web:',
      '    dependencies:',
      '      next:',
      '        specifier: 16.5.1',
      '        version: 16.5.1(react@19.3.1)',
      'packages:',
      '  prisma@7.10.1: {}',
      '',
    ].join('\n'),
    'apps/api/package.json': JSON.stringify({
      name: 'api',
      scripts: {
        test: 'node --experimental-vm-modules ./node_modules/jest/bin/jest.js',
        typecheck: 'tsc --noEmit -p tsconfig.json',
      },
    }),
    'apps/api/jest.config.js': "module.exports = { transform: { '^.+\\\\.ts$': '@swc/jest' }, coverageProvider: 'istanbul' };\n",
    'packages/core/package.json': JSON.stringify({
      name: '@fixture/core',
      scripts: {
        test: 'node --experimental-vm-modules ./node_modules/jest/bin/jest.js',
        typecheck: 'tsc --noEmit',
      },
    }),
    'packages/core/jest.config.js':
      "module.exports = { transform: { '^.+\\\\.ts$': ['ts-jest', { isolatedModules: true }] }, coverageProvider: 'istanbul' };\n",
    'apps/web/package.json': JSON.stringify({ name: 'web', scripts: { test: 'vitest run' } }),
  };
}

function withWorkspace(mutate, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'ws-check-'));
  try {
    const files = baseFiles();
    mutate(files);
    for (const [name, text] of Object.entries(files)) {
      if (text === null) continue;
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function run(root, ...args) {
  const res = spawnSync(process.execPath, [script, '--root', root, ...args], { encoding: 'utf8' });
  return { ...res, text: `${res.stdout}${res.stderr}` };
}

test('the repository itself passes and prints versions, runners and the queue option', () => {
  const res = run(repoRoot);
  expect(res.status).toBe(0);
  expect(res.stdout).toMatch(/prisma\s+7\./);
  expect(res.stdout).toMatch(/@nestjs\/core\s+12\./);
  expect(res.stdout).toMatch(/next\s+16\./);
  expect(res.stdout).toMatch(/typescript\s+6\.0\./);
  expect(res.stdout).toMatch(/queue option: off/);
  expect(res.stdout).toMatch(/api: jest/);
  expect(res.stdout).toMatch(/worker: jest/);
});

test('the fixture workspace passes', () => {
  withWorkspace(() => {}, (dir) => {
    const res = run(dir);
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/prisma\s+7\.10\.1/);
    expect(res.stdout).toMatch(/queue option: off/);
  });
});

test('a lock file with a leading environment document is read from its last document', () => {
  withWorkspace((f) => {
    f['pnpm-lock.yaml'] = `lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      '@pnpm/exe':\n        specifier: 12.29.0\n        version: 12.29.0\n\n---\n${f['pnpm-lock.yaml']}`;
  }, (dir) => {
    const res = run(dir);
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/prisma\s+7\.10\.1/);
  });
});

test('Prisma 6 fails and the message names prisma and its version', () => {
  withWorkspace((f) => {
    f['pnpm-lock.yaml'] = f['pnpm-lock.yaml'].replace('7.10.1(typescript@6.0.3)', '6.19.0(typescript@6.0.3)');
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toMatch(/prisma/);
    expect(res.text).toMatch(/6\.19\.0/);
  });
});

test('a range in a manifest that resolves to an older major fails: the lock decides', () => {
  withWorkspace((f) => {
    f['package.json'] = JSON.stringify({ name: 'fixture', devDependencies: { typescript: '^6.0.0' } });
    f['pnpm-lock.yaml'] = f['pnpm-lock.yaml'].replace('version: 6.0.3\n', 'version: 5.9.3\n');
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toMatch(/typescript/);
    expect(res.text).toMatch(/5\.9\.3/);
  });
});

test('bullmq in a manifest fails and the manifest is named', () => {
  withWorkspace((f) => {
    f['packages/core/package.json'] = JSON.stringify({
      name: '@fixture/core',
      dependencies: { bullmq: '^5.0.0' },
      scripts: { test: 'node --experimental-vm-modules ./node_modules/jest/bin/jest.js', typecheck: 'tsc --noEmit' },
    });
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('packages/core/package.json');
    expect(res.text).toContain('bullmq');
  });
});

test('ioredis in one package manifest fails and names the manifest', () => {
  withWorkspace((f) => {
    f['apps/api/package.json'] = JSON.stringify({
      name: 'api',
      devDependencies: { ioredis: '^5.0.0' },
      scripts: { test: 'node --experimental-vm-modules ./node_modules/jest/bin/jest.js', typecheck: 'tsc --noEmit' },
    });
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('apps/api/package.json');
    expect(res.text).toContain('ioredis');
  });
});

test('a queue library in the lock file fails', () => {
  withWorkspace((f) => {
    f['pnpm-lock.yaml'] += '  bullmq@5.1.0: {}\n';
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('bullmq');
  });
});

test('pg-boss alone is the allowed queue library', () => {
  withWorkspace((f) => {
    f['packages/core/package.json'] = JSON.stringify({
      name: '@fixture/core',
      dependencies: { 'pg-boss': '^12.0.0' },
      scripts: { test: 'node --experimental-vm-modules ./node_modules/jest/bin/jest.js', typecheck: 'tsc --noEmit' },
    });
  }, (dir) => {
    const res = run(dir);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('pg-boss');
  });
});

test('a second queue library next to pg-boss fails and is named', () => {
  withWorkspace((f) => {
    f['packages/core/package.json'] = JSON.stringify({
      name: '@fixture/core',
      dependencies: { 'pg-boss': '^12.0.0', 'graphile-worker': '^0.16.0' },
      scripts: { test: 'node --experimental-vm-modules ./node_modules/jest/bin/jest.js', typecheck: 'tsc --noEmit' },
    });
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('graphile-worker');
  });
});

test('a redis service in a compose fragment fails', () => {
  withWorkspace((f) => {
    f['compose/cache.yml'] = 'services:\n  cache:\n    image: redis:7\n';
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('compose/cache.yml');
  });
});

test('a probe folder under tools/probes is not read', () => {
  withWorkspace((f) => {
    f['tools/probes/queue/package.json'] = JSON.stringify({ name: 'probe', dependencies: { bullmq: '^5.0.0' } });
  }, (dir) => {
    expect(run(dir).status).toBe(0);
  });
});

test('a package whose test target runs another runner fails and names the project', () => {
  withWorkspace((f) => {
    f['packages/core/package.json'] = JSON.stringify({
      name: '@fixture/core',
      scripts: { test: 'vitest run', typecheck: 'tsc --noEmit' },
    });
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('packages/core');
    expect(res.text).toMatch(/vitest|jest/);
  });
});

test('a test target without --experimental-vm-modules fails', () => {
  withWorkspace((f) => {
    f['packages/core/package.json'] = JSON.stringify({
      name: '@fixture/core',
      scripts: { test: 'jest', typecheck: 'tsc --noEmit' },
    });
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('packages/core');
    expect(res.text).toContain('experimental-vm-modules');
  });
});

test('ts-jest without isolatedModules type-checks in its transformer and fails', () => {
  withWorkspace((f) => {
    f['packages/core/jest.config.js'] = "module.exports = { preset: 'ts-jest', coverageProvider: 'istanbul' };\n";
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('packages/core');
    expect(res.text).toContain('ts-jest');
  });
});

test('a project without a typecheck target fails', () => {
  withWorkspace((f) => {
    f['packages/core/package.json'] = JSON.stringify({
      name: '@fixture/core',
      scripts: { test: 'node --experimental-vm-modules ./node_modules/jest/bin/jest.js' },
    });
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('packages/core');
    expect(res.text).toContain('typecheck');
  });
});

test('the v8 coverage provider fails: istanbul is pinned', () => {
  withWorkspace((f) => {
    f['apps/api/jest.config.js'] = "module.exports = { transform: { '^.+\\\\.ts$': '@swc/jest' }, coverageProvider: 'v8' };\n";
  }, (dir) => {
    const res = run(dir);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('apps/api');
    expect(res.text).toContain('istanbul');
  });
});
