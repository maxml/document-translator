import { test, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A4 properties of the workspace check that the existing spec does not pin.
// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = join(repoRoot, 'tools/workspace/check.mjs');

const jestScripts = {
  test: 'node --experimental-vm-modules ./node_modules/jest/bin/jest.js',
  typecheck: 'tsc --noEmit -p tsconfig.json',
};
const swcConfig = "module.exports = { transform: { '^.+\\\\.ts$': '@swc/jest' }, coverageProvider: 'istanbul' };\n";

// The same passing workspace as check.spec.mjs: four resolved versions, api and one package on jest.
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
      'packages:',
      '  prisma@7.10.1: {}',
      '',
    ].join('\n'),
    'apps/api/package.json': JSON.stringify({ name: 'api', scripts: jestScripts }),
    'apps/api/jest.config.js': swcConfig,
    'packages/core/package.json': JSON.stringify({ name: '@fixture/core', scripts: jestScripts }),
    'packages/core/jest.config.js': swcConfig,
    'packages/core/project.json': JSON.stringify({ name: '@fixture/core', projectType: 'library' }),
  };
}

function withWorkspace(mutate, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'ws-targets-'));
  try {
    const files = baseFiles();
    mutate(files);
    for (const [name, text] of Object.entries(files)) {
      if (text === null) continue;
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    const res = spawnSync(process.execPath, [script, '--root', dir], { encoding: 'utf8' });
    return fn({ ...res, text: `${res.stdout}${res.stderr}` });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the fixture passes', () => {
  withWorkspace(() => {}, (res) => {
    expect(res.status).toBe(0);
  });
});

test('a package whose Nx test target (project.json) runs another runner fails and is named', () => {
  // Nx takes a target of project.json over the package.json script of the same name, so this is the test
  // target that `pnpm nx run-many -t test` runs.
  withWorkspace((f) => {
    f['packages/core/project.json'] = JSON.stringify({
      name: '@fixture/core',
      projectType: 'library',
      targets: { test: { executor: 'nx:run-commands', options: { cwd: 'packages/core', command: 'vitest run' } } },
    });
  }, (res) => {
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('packages/core');
  });
});

test('a package under packages/ with no test target at all fails: every package runs its tests on Jest', () => {
  withWorkspace((f) => {
    f['packages/core/package.json'] = JSON.stringify({ name: '@fixture/core', scripts: { typecheck: 'tsc --noEmit' } });
    f['packages/core/jest.config.js'] = null;
  }, (res) => {
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('packages/core');
  });
});

test('a second queue library outside the fixed list (BullMQ Pro) fails and is named', () => {
  withWorkspace((f) => {
    f['packages/core/package.json'] = JSON.stringify({
      name: '@fixture/core', scripts: jestScripts, dependencies: { '@taskforcesh/bullmq-pro': '^7.0.0' },
    });
  }, (res) => {
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('bullmq-pro');
  });
});

test('a tsconfig that maps another project to its source fails and names the file and the alias', () => {
  for (const file of ['tsconfig.json', 'tsconfig.test.json']) {
    withWorkspace((f) => {
      f[`packages/core/${file}`] = JSON.stringify({
        compilerOptions: { paths: { '@fixture/other': ['../other/src/index.ts'], '@/*': ['./src/*'] } },
      });
    }, (res) => {
      expect(res.status).not.toBe(0);
      expect(res.text).toContain(`packages/core/${file}`);
      expect(res.text).toContain('@fixture/other');
      expect(res.text).not.toContain('paths maps @/*');
    });
  }
});

test('a tsconfig with paths inside its own project, or none, passes', () => {
  withWorkspace((f) => {
    f['packages/core/tsconfig.json'] = JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } });
    f['packages/core/tsconfig.build.json'] = JSON.stringify({ compilerOptions: { paths: {} } });
  }, (res) => {
    expect(res.status).toBe(0);
  });
});

test('the printed queue line reports what was found, not a constant', () => {
  withWorkspace((f) => {
    f['packages/core/package.json'] = JSON.stringify({
      name: '@fixture/core', scripts: jestScripts, dependencies: { bullmq: '^5.0.0' },
    });
  }, (res) => {
    expect(res.status).not.toBe(0);
    expect(res.stdout).not.toMatch(/queue libraries: none/);
  });
});
