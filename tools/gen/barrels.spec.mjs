import { test, expect } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { CONVENTIONS } from './conventions.mjs';
import {
  changedPaths,
  cleanup,
  copyOfRepo,
  gen,
  git,
  read,
  repoRoot,
  tmpRepo,
  write,
} from './testkit.mjs';

// The conventions the ticket lists, written out once so that a convention cannot vanish from the table unseen.
const LISTED = [
  'apps/api/src/{f}/{f}.module.ts',
  'apps/api/src/{f}/startup.ts',
  'apps/worker/src/{n}/handler.ts',
  'apps/worker/src/{n}/startup.ts',
  'packages/formats/src/adapters/{id}/index.ts',
  'packages/{n}/src/inspector.ts',
  'apps/api/src/mcp/tools/{n}.tool.ts',
  'packages/shared-types/src/errors/{domain}.ts',
  'packages/intake/src/sources/{kind}/index.ts',
  'packages/intake/src/request-fields/{n}.ts',
  'packages/intake/src/renditions/{n}.ts',
  'packages/{n}/src/post-engine-step.ts',
  'packages/glossary/src/field-values/{v}.ts',
  'apps/web/src/{f}/nav.ts',
  'apps/web/src/{f}/job-panel.tsx',
  'apps/web/src/{f}/translate-field.tsx',
  'packages/ui/src/screens/{app}/{screen}/index.ts',
];

/** The path a fixture entry of a convention takes: every placeholder becomes one name. */
const fixturePath = (pattern, name = 'zz-fixture') => pattern.replace(/\{[^}]+\}/g, name);

test('the table holds every convention the ticket lists', () => {
  expect(CONVENTIONS.map((c) => c.pattern).sort()).toEqual([...LISTED].sort());
});

test('each convention registers a new entry without editing a shared file', () => {
  const dir = copyOfRepo();
  try {
    expect(gen('barrels.mjs', dir).status).toBe(0);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '--allow-empty', '-m', 'barrels settled');
    expect(changedPaths(dir)).toEqual([]);
    for (const convention of CONVENTIONS) {
      const path = fixturePath(convention.pattern);
      write(
        dir,
        path,
        convention.ordered ? 'export const order = 7;\n' : 'export const fixture = 1;\n',
      );
      const res = gen('barrels.mjs', dir);
      expect({ id: convention.id, status: res.status, err: res.err }).toEqual({
        id: convention.id,
        status: 0,
        err: '',
      });
      expect({ id: convention.id, changed: changedPaths(dir) }).toEqual({
        id: convention.id,
        changed: [convention.output, path].sort(),
      });
      const barrel = read(dir, convention.output);
      expect(barrel).toContain(`export const ${convention.name} = [`);
      expect(barrel).toContain(`path: '${path}'`);
      git(dir, 'add', '-A');
      git(dir, 'commit', '-q', '-m', convention.id);
    }
    // The barrels are committed files that the format check reads: they must be formatted already.
    const outputs = CONVENTIONS.map((c) => c.output);
    const prettier = spawnSync(
      process.execPath,
      [
        join(repoRoot, 'node_modules/prettier/bin/prettier.cjs'),
        '--config',
        join(repoRoot, '.prettierrc'),
        '--check',
        ...outputs,
      ],
      { cwd: dir, encoding: 'utf8' },
    );
    expect({ status: prettier.status, out: prettier.stdout + prettier.stderr }).toMatchObject({
      status: 0,
    });
  } finally {
    cleanup(dir);
  }
});

test('the generated import of a barrel points at the added file', () => {
  const dir = tmpRepo({
    'apps/api/src/billing/billing.module.ts': 'export class BillingModule {}\n',
  });
  try {
    expect(gen('barrels.mjs', dir).status).toBe(0);
    const text = read(dir, 'apps/api/src/generated/modules.ts');
    expect(text).toContain("import * as entry0 from '../billing/billing.module';");
    expect(text).toContain(
      "  {\n    id: 'billing',\n    path: 'apps/api/src/billing/billing.module.ts',\n    module: entry0,\n  },\n",
    );
  } finally {
    cleanup(dir);
  }
});

test.each([
  ['a module file whose name differs from its folder', 'apps/api/src/accounts/users.module.ts'],
  ['a second module file in a feature folder', 'apps/api/src/billing/other.module.ts'],
])('%s fails generation and the path is named', (_name, path) => {
  const dir = tmpRepo({
    'apps/api/src/billing/billing.module.ts': 'export {};\n',
    [path]: 'export {};\n',
  });
  try {
    for (const args of [[], ['--check']]) {
      const res = gen('barrels.mjs', dir, ...args);
      expect(res.status).not.toBe(0);
      expect(res.err).toContain(path);
    }
    expect(changedPaths(dir)).toEqual([]);
  } finally {
    cleanup(dir);
  }
});

test.each([
  [
    'a module file two folders below the source folder',
    'apps/api/src/billing/invoices/invoices.module.ts',
  ],
  ['a worker handler one folder too deep', 'apps/worker/src/pdf/sub/handler.ts'],
  ['a start-up hook one folder too deep', 'apps/worker/src/pdf/sub/startup.ts'],
  ['a navigation entry one folder too deep', 'apps/web/src/home/sub/nav.ts'],
  ['an inspector one folder too deep', 'packages/scanner/src/sub/inspector.ts'],
  ['a tool file in a sub folder', 'apps/api/src/mcp/tools/sub/search.tool.ts'],
])('%s fails generation and is named', (_name, path) => {
  const dir = tmpRepo({ [path]: 'export const order = 1;\n' });
  try {
    const res = gen('barrels.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(res.err).toContain(path);
  } finally {
    cleanup(dir);
  }
});

test('an index file deeper than its convention is an ordinary file, not an error', () => {
  const dir = tmpRepo({
    'packages/formats/src/adapters/markdown/index.ts': 'export {};\n',
    'packages/formats/src/adapters/markdown/transcript-profile/index.ts': 'export {};\n',
  });
  try {
    const res = gen('barrels.mjs', dir);
    expect({ status: res.status, err: res.err }).toEqual({ status: 0, err: '' });
  } finally {
    cleanup(dir);
  }
});

test('a file under a generated folder, an index and a spec file are not registered and not an error', () => {
  const dir = tmpRepo({
    'apps/api/src/generated/generated.module.ts': 'export {};\n',
    'packages/shared-types/src/errors/index.ts': 'export {};\n',
    'packages/shared-types/src/errors/auth.spec.ts': 'export {};\n',
  });
  try {
    expect(gen('barrels.mjs', dir).status).toBe(0);
    expect(changedPaths(dir)).toEqual([]);
  } finally {
    cleanup(dir);
  }
});

test('an area configuration file adds a convention and overrides the output of a built-in one', () => {
  const config = JSON.stringify({
    conventions: [
      { id: 'upload-inspectors', output: 'packages/custom/src/generated/inspectors.ts' },
      {
        id: 'extra',
        pattern: 'packages/extra/src/{n}/entry.ts',
        output: 'packages/extra/src/generated/entries.ts',
        name: 'extraEntries',
      },
    ],
  });
  const dir = tmpRepo({
    'tools/gen/barrels.config.custom.json': config,
    'packages/alpha/src/inspector.ts': 'export {};\n',
    'packages/extra/src/one/entry.ts': 'export {};\n',
  });
  try {
    expect(gen('barrels.mjs', dir).status).toBe(0);
    const inspectors = read(dir, 'packages/custom/src/generated/inspectors.ts');
    expect(inspectors).toContain("from '../../../alpha/src/inspector'");
    expect(read(dir, 'packages/extra/src/generated/entries.ts')).toContain(
      'export const extraEntries = [',
    );
    expect(changedPaths(dir).some((p) => p.includes('quarantine'))).toBe(false);
  } finally {
    cleanup(dir);
  }
});

test('deleting the last entry empties the barrel and the check names a stale barrel', () => {
  const dir = tmpRepo({ 'apps/worker/src/pdf/handler.ts': 'export {};\n' });
  try {
    expect(gen('barrels.mjs', dir).status).toBe(0);
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', 'generated');
    expect(gen('barrels.mjs', dir, '--check').status).toBe(0);
    git(dir, 'rm', '-q', 'apps/worker/src/pdf/handler.ts');
    const stale = gen('barrels.mjs', dir, '--check');
    expect(stale.status).not.toBe(0);
    expect(stale.err).toContain('apps/worker/src/generated/handlers.ts');
    expect(gen('barrels.mjs', dir).status).toBe(0);
    expect(read(dir, 'apps/worker/src/generated/handlers.ts')).toContain(
      'export const workerHandlers = [] as const;',
    );
  } finally {
    cleanup(dir);
  }
});
