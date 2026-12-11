import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { queueModule, setupQueueEnv, seedJob, teardownQueueEnv, testingEntry } from '../test/queue-helpers';

const ROOT = path.resolve(__dirname, '../../..');
const SCAN_EXT = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'generated', '.next', '.git']);
type Violation = { file: string; rule: string };

const isTestFile = (rel: string): boolean => {
  const parts = rel.split(/[\\/]/);
  return /(?:\.spec\.|\.test\.)/.test(path.basename(rel)) ||
    parts.some((part) => ['test', 'tests', '__tests__'].includes(part));
};

const walk = (dir: string): string[] => {
  const files: string[] = [];
  const visit = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      const rel = path.relative(dir, full).split(path.sep).join('/');
      if (entry.isDirectory() && !SKIP_DIRS.has(entry.name)) visit(full);
      else if (entry.isFile() && SCAN_EXT.includes(path.extname(entry.name))) files.push(rel);
    }
  };
  visit(dir);
  return files;
};

const check = (root: string): { status: number | null; violations: Violation[] } => {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'packages/queue/bin/check-surface.mjs'), '--root', root], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: '' },
  });
  return { status: result.status, violations: JSON.parse(result.stdout).violations };
};

const tempRoots: string[] = [];
const tmpTree = (files: Record<string, string>): string => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt021-surface-'));
  tempRoots.push(root);
  for (const [rel, contents] of Object.entries(files)) {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  return root;
};

afterAll(() => {
  for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

describe('repository', () => {
  test('the build check passes on the repository and exactly one production file imports the queue library', () => {
    const result = check(ROOT);
    expect(result.status).toBe(0);
    expect(result.violations).toEqual([]);
    const matches: string[] = [];
    for (const rel of walk(ROOT)) {
      // Research probes under tools/probes call the library on purpose and ship nothing.
      if (isTestFile(rel) || rel === 'packages/queue/bin/check-surface.mjs' || rel.startsWith('tools/probes/')) continue;
      const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      if (/^\s*(?:import|export)\b[^;]*?['"]pg-boss(?:\/[^'"]*)?['"]/m.test(source) ||
        /\brequire\(\s*['"]pg-boss(?:\/[^'"]*)?['"]/.test(source) ||
        /\bimport\(\s*['"]pg-boss(?:\/[^'"]*)?['"]/.test(source)) matches.push(rel);
    }
    expect(matches.sort()).toEqual(['packages/queue/src/boss.ts']);
  });
});

describe('ledger fencing subpath (conductor decision)', () => {
  test('only files of the queue package import the ledger fence-maker, and the queue does', () => {
    const importers: string[] = [];
    for (const rel of walk(ROOT)) {
      if (isTestFile(rel) || rel.startsWith('packages/ledger/')) continue;
      const source = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      if (/['"](?:@document-translator\/ledger\/fencing|(?:\.{1,2}\/)+(?:packages\/)?ledger\/src\/fencing)(?:\.ts)?['"]/.test(source)) importers.push(rel);
    }
    expect(importers.length).toBeGreaterThan(0);
    expect(importers.filter((rel) => !rel.startsWith('packages/queue/'))).toEqual([]);
  });
});

describe('build check', () => {
  const libraryCases: Array<{ name: string; files: Record<string, string>; expected: Violation[] }> = [
    {
      name: 'allows the boss module',
      files: { 'packages/queue/src/boss.ts': "import PgBoss from 'pg-boss';" },
      expected: [],
    },
    {
      name: 'rejects an import',
      files: { 'apps/worker/src/x.ts': "import { PgBoss } from 'pg-boss';" },
      expected: [{ file: 'apps/worker/src/x.ts', rule: 'queue-library-import' }],
    },
    {
      name: 'rejects require',
      files: { 'apps/worker/src/x.ts': "const b = require('pg-boss');" },
      expected: [{ file: 'apps/worker/src/x.ts', rule: 'queue-library-import' }],
    },
    {
      name: 'rejects dynamic import',
      files: { 'apps/worker/src/x.ts': "const m = await import('pg-boss');" },
      expected: [{ file: 'apps/worker/src/x.ts', rule: 'queue-library-import' }],
    },
    {
      name: 'rejects re-export',
      files: { 'apps/worker/src/x.ts': "export * from 'pg-boss';" },
      expected: [{ file: 'apps/worker/src/x.ts', rule: 'queue-library-import' }],
    },
    {
      name: 'rejects a library subpath',
      files: { 'apps/worker/src/x.ts': "import 'pg-boss/dist/index.js';" },
      expected: [{ file: 'apps/worker/src/x.ts', rule: 'queue-library-import' }],
    },
    {
      name: 'rejects imports elsewhere in the queue package',
      files: { 'packages/queue/src/other.ts': "import PgBoss from 'pg-boss';" },
      expected: [{ file: 'packages/queue/src/other.ts', rule: 'queue-library-import' }],
    },
    {
      name: 'ignores spec files',
      files: { 'apps/worker/src/x.spec.ts': "import PgBoss from 'pg-boss';" },
      expected: [],
    },
    {
      name: 'ignores node_modules',
      files: { 'node_modules/foo/x.ts': "import PgBoss from 'pg-boss';" },
      expected: [],
    },
    {
      name: 'ignores research probes',
      files: { 'tools/probes/queue-transaction/db.mjs': "import PgBoss from 'pg-boss';" },
      expected: [],
    },
    {
      name: 'ignores generated files',
      files: { 'apps/worker/src/generated/x.ts': "import PgBoss from 'pg-boss';" },
      expected: [],
    },
  ];

  test.each(libraryCases)('$name', ({ files, expected }) => {
    const result = check(tmpTree(files));
    expect(result.status).toBe(expected.length === 0 ? 0 : 1);
    expect(result.violations).toEqual(expected);
  });
});

describe('testing entry boundary', () => {
  const testingCases: Array<{ name: string; files: Record<string, string>; expected: Violation[] }> = [
    {
      name: 'rejects the package testing entry',
      files: { 'apps/worker/src/y.ts': "import { makeFencedTx } from '@document-translator/queue/testing';" },
      expected: [{ file: 'apps/worker/src/y.ts', rule: 'testing-entry-import' }],
    },
    {
      name: 'rejects a relative testing entry import',
      files: { 'apps/worker/src/y.ts': "import { makeFencedTx } from '../../../packages/queue/testing';" },
      expected: [{ file: 'apps/worker/src/y.ts', rule: 'testing-entry-import' }],
    },
    {
      name: 'rejects a relative testing entry require',
      files: { 'apps/api/src/y.ts': "const t = require('../../../packages/queue/testing.ts');" },
      expected: [{ file: 'apps/api/src/y.ts', rule: 'testing-entry-import' }],
    },
    {
      name: 'ignores spec files',
      files: { 'apps/worker/src/y.spec.ts': "import { makeFencedTx } from '@document-translator/queue/testing';" },
      expected: [],
    },
    {
      name: 'ignores test directories',
      files: { 'packages/ledger/test/helper.ts': "import { makeFencedTx } from '../../queue/testing';" },
      expected: [],
    },
    {
      name: 'allows the public package entry',
      files: { 'apps/worker/src/y.ts': "import { createQueue } from '@document-translator/queue';" },
      expected: [],
    },
    {
      name: 'allows other package names',
      files: { 'apps/worker/src/y.ts': "import x from '@document-translator/testing';" },
      expected: [],
    },
  ];

  test.each(testingCases)('$name', ({ files, expected }) => {
    const result = check(tmpTree(files));
    expect(result.status).toBe(expected.length === 0 ? 0 : 1);
    expect(result.violations).toEqual(expected);
  });
});

describe('exports', () => {
  test('the public entry exports two names and the testing entry is not among them', () => {
    expect(Object.keys(queueModule()).sort()).toEqual(['QueueError', 'createQueue']);
    expect(Object.keys(testingEntry())).toContain('makeFencedTx');
    expect(typeof queueModule().makeFencedTx).toBe('undefined');
  });
});

describe('queue object', () => {
  let env: any;
  beforeAll(async () => { env = await setupQueueEnv({ start: false }); });
  afterAll(async () => { await teardownQueueEnv(env); });

  test('the queue object has exactly the six keys', () => {
    expect(Object.keys(env.queue).sort()).toEqual(['complete', 'enqueue', 'fencedWrite', 'fetch', 'start', 'stop']);
  });
});

describe('fenced transaction integration', () => {
  let env: any;
  beforeAll(async () => { env = await setupQueueEnv({ start: false }); });
  afterAll(async () => { await teardownQueueEnv(env); });

  test('a fenced transaction made by the testing entry is the only other constructor and runs through the ledger', async () => {
    await require('../../ledger/test/ledger-helpers').declareStages();
    const seeded: any = await seedJob(env);
    const ledger: any = require('../../ledger/src');
    const result = await env.app.$transaction(async (tx: any) => {
      const f: any = testingEntry().makeFencedTx(tx);
      return ledger.reserve(f, {
        jobId: seeded.jobId,
        subjectId: 's',
        turnIndex: 0,
        stage: 'improve',
        estimatedCostMicros: 1,
        capMicros: 100,
      });
    });
    expect(result.attempt).toBe(1);
  });
});

describe('types', () => {
  jest.setTimeout(300000);
  const typecheck = (body: string): any[] => {
    const ts = require('typescript');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dt021-types-'));
    try {
      const fixture = path.join(dir, 'fixture.ts');
      const source = [
        `import { createQueue } from '${path.join(ROOT, 'packages/queue/src/index').replace(/\\/g, '/')}'`,
        `import { makeFencedTx } from '${path.join(ROOT, 'packages/queue/testing').replace(/\\/g, '/')}'`,
        'declare const q: ReturnType<typeof createQueue>;',
        'declare const tx: Parameters<typeof q.enqueue>[0];',
        'declare const held: Parameters<typeof q.complete>[1];',
        'declare const item: Parameters<typeof q.enqueue>[1];',
        'declare const fn: any;',
        body,
      ].join('\n');
      fs.writeFileSync(fixture, source);
      const options = {
        strict: true,
        noEmit: true,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        moduleResolution: ts.ModuleResolutionKind.Node10,
        esModuleInterop: true,
        skipLibCheck: true,
        types: ['node'],
        typeRoots: [path.join(ROOT, 'node_modules/@types')],
        baseUrl: ROOT,
        paths: {
          '@document-translator/db': ['packages/db/src/index.ts'],
          '@document-translator/config': ['packages/config/src/index.ts'],
          '@document-translator/ledger': ['packages/ledger/src/index.ts'],
        },
      };
      const program = ts.createProgram([fixture], options);
      const found = ts.getPreEmitDiagnostics(program).filter((diagnostic: any) =>
        diagnostic.file && path.resolve(diagnostic.file.fileName) === path.resolve(fixture) &&
        diagnostic.category === ts.DiagnosticCategory.Error);
      // An unresolved import would make every "must not compile" case pass for the wrong reason.
      if (found.some((diagnostic: any) => diagnostic.code === 2307 || diagnostic.code === 2792)) throw new Error('fixture import is unresolved');
      return found;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };

  test('accepts the valid calls', () => {
    const diagnostics = typecheck('void q.enqueue(tx, item); void q.fencedWrite(held, fn, { rows: 1 }); void q.complete(makeFencedTx(tx), held);');
    expect(diagnostics).toHaveLength(0);
  });

  test('enqueue requires the transaction argument', () => {
    expect(typecheck('void q.enqueue(item);').length).toBeGreaterThan(0);
  });

  test('complete rejects a plain transaction', () => {
    expect(typecheck('void q.complete(tx, held);').some((diagnostic: any) => diagnostic.code === 2345)).toBe(true);
  });

  test('complete rejects a spread copy of a fenced transaction', () => {
    expect(typecheck('void q.complete({ ...makeFencedTx(tx) }, held);').some((diagnostic: any) => diagnostic.code === 2345)).toBe(true);
  });

  test('fencedWrite requires its rows options', () => {
    expect(typecheck('void q.fencedWrite(held, fn);').length).toBeGreaterThan(0);
  });
});
