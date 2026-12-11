// Review round 1 of DT-021: failing tests for the reviewer's findings (build check, catalogue, worker manifest).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(__dirname, '../../..');
type Violation = { file: string; rule: string };

const tempRoots: string[] = [];
afterAll(() => {
  for (const root of tempRoots) fs.rmSync(root, { recursive: true, force: true });
});

function tmpTree(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt021-r1-'));
  tempRoots.push(root);
  for (const [rel, contents] of Object.entries(files)) {
    const target = path.join(root, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  return root;
}

function check(root: string): { status: number | null; violations: Violation[] } {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'packages/queue/bin/check-surface.mjs'), '--root', root], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { PATH: process.env.PATH ?? '' },
  });
  return { status: result.status, violations: JSON.parse(result.stdout).violations };
}

const flagged = (root: string, file: string): boolean => check(root).violations.some((v) => v.file === file);

describe('R1-F7: the tools/probes exemption is not a path for production code to reach the queue library', () => {
  test('a production file that imports a probe module which calls the library fails the check', () => {
    const root = tmpTree({
      'packages/queue/src/boss.ts': "import { PgBoss } from 'pg-boss';\nexport const B = PgBoss;\n",
      'tools/probes/queue-transaction/db.mjs': "import { PgBoss } from 'pg-boss';\nexport const boss = (url) => new PgBoss(url);\n",
      'apps/api/src/sneaky.ts': "import { boss } from '../../../tools/probes/queue-transaction/db.mjs';\nexport const b = boss(process.env.DATABASE_URL);\n",
    });
    expect(flagged(root, 'apps/api/src/sneaky.ts')).toBe(true);
  });
});

describe('R1-F8: specifier forms that reach the library or the testing entry and pass the check', () => {
  const base = { 'packages/queue/src/boss.ts': "import { PgBoss } from 'pg-boss';\nexport const B = PgBoss;\n", 'packages/queue/testing.ts': 'export const makeFencedTx = (tx: any) => tx;\n' };
  test.each([
    ['dynamic import with a template literal', 'apps/api/src/a.ts', 'export const load = () => import(`pg-boss`);\n'],
    ['require with a template literal', 'apps/api/src/b.ts', 'const { PgBoss } = require(`pg-boss`);\nexport const B = PgBoss;\n'],
    ['the testing entry named with its file extension', 'apps/api/src/c.ts', "import { makeFencedTx } from '@document-translator/queue/testing.ts';\nexport const f = makeFencedTx;\n"],
    ['the testing entry named as .js', 'apps/api/src/d.ts', "import { makeFencedTx } from '@document-translator/queue/testing.js';\nexport const f = makeFencedTx;\n"],
    ['a deep import of the module that wraps the library', 'apps/api/src/e.ts', "import { createBoss } from '@document-translator/queue/src/boss';\nexport const b = createBoss;\n"],
  ])('%s fails the check', (_name, file, source) => {
    const root = tmpTree({ ...base, [file]: source });
    expect(flagged(root, file)).toBe(true);
  });
});

describe('R1-F9: the fence-maker reached by a relative path outside the ledger and the queue', () => {
  test('a production file importing markFenced from the ledger sources by a relative path fails the build check', () => {
    const root = tmpTree({
      'packages/queue/src/boss.ts': "import { PgBoss } from 'pg-boss';\nexport const B = PgBoss;\n",
      'packages/ledger/src/fenced.ts': 'export const markFenced = (tx: any) => tx;\n',
      'apps/api/src/forge.ts': "import { markFenced } from '../../../packages/ledger/src/fenced';\nexport const forge = markFenced;\n",
    });
    expect(flagged(root, 'apps/api/src/forge.ts')).toBe(true);
  });
});

describe('R1-F10: the worker declares the packages its entry imports', () => {
  test.each(['@document-translator/queue', '@document-translator/db'])('%s is a workspace dependency of apps/worker (tsc -p apps/worker/tsconfig.json fails TS2307 without it)', (name) => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps/worker/package.json'), 'utf8'));
    expect({ ...manifest.dependencies, ...manifest.devDependencies }[name]).toMatch(/^workspace:/);
  });
});

describe('R1-F11: the queue error codes have their catalogue and messages (DT-007 convention, owned by this ticket)', () => {
  test('every code QueueError can carry is in packages/shared-types/src/errors/queue.ts with a message and a next step', () => {
    const source = fs.readFileSync(path.join(ROOT, 'packages/queue/src/errors.ts'), 'utf8');
    const union = /export type QueueErrorCode\s*=([^;]*);/.exec(source);
    expect(union).not.toBeNull();
    const codes = [...union![1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!).sort();
    expect(codes.length).toBeGreaterThan(0);
    const catalogueFile = path.join(ROOT, 'packages/shared-types/src/errors/queue.ts');
    const messagesFile = path.join(ROOT, 'packages/shared-types/src/errors/queue.messages.json');
    expect({ catalogue: fs.existsSync(catalogueFile), messages: fs.existsSync(messagesFile) }).toEqual({ catalogue: true, messages: true });
    const catalogue = require(catalogueFile);
    const declared = Object.values(catalogue).flatMap((v: any) => (v && typeof v === 'object' ? Object.keys(v) : [])).sort();
    expect(declared).toEqual(codes);
    const messages = JSON.parse(fs.readFileSync(messagesFile, 'utf8'));
    for (const code of codes) expect(Object.keys(messages[code] ?? {}).sort()).toEqual(['message', 'next_step']);
  });
});
