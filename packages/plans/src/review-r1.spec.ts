import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Review round 1 of DT-078: failing tests written by the reviewer before any fix.
const repoRoot = path.resolve(__dirname, '../../..');
const roots: string[] = [];

function check(o: { root: string; expected?: unknown[] }) {
  return require('./surface').checkPlanLimitSurface(o);
}

function makeTree(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt078-r1-'));
  roots.push(root);
  for (const [file, contents] of Object.entries(files)) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  }
  return root;
}

afterAll(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});

const GATE = 'apps/api/src/uploads/release-gate.ts';
const expectedGate = [{ id: 'release-gate', ticket: 'DT-045', limit: 'pdf_bytes', reader: 'limitsFor' }];
const gateMarker = `export const planLimitEnforcer = { id: 'release-gate', limit: 'pdf_bytes', reader: 'limitsFor' } as const;`;

describe('review r1: the surface check survives the project formatter', () => {
  // F3. The project's prettier config (printWidth 100, trailingComma all) rewrites a marker longer than 100
  // characters into a multi-line object with a trailing comma; the check must still read it.
  test('admit.ts formatted by the repository prettier config is still found as admit-job', async () => {
    const { spawnSync } = require('node:child_process');
    const file = path.join(repoRoot, 'packages/plans/src/admit.ts');
    const bin = path.join(repoRoot, 'node_modules/prettier/bin/prettier.cjs');
    const run = spawnSync(process.execPath, [bin, '--stdin-filepath', file], {
      cwd: repoRoot,
      input: fs.readFileSync(file, 'utf8'),
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: os.tmpdir() },
    });
    expect(run.status).toBe(0);
    const formatted: string = run.stdout;
    const root = makeTree({
      'packages/plans/src/admit.ts': formatted,
      'docs/decisions/DT-078.md': 'fragment\n',
    });
    const result = await check({
      root,
      expected: [{ id: 'admit-job', ticket: 'DT-078', limit: 'translations_at_once', reader: 'limitsFor' }],
    });
    expect(result.failures).toEqual([]);
    expect(result.found.map((x: { id: string }) => x.id)).toEqual(['admit-job']);
  });

  test('a multi-line marker of an unlisted enforcer that compares with a constant still fails', async () => {
    const root = makeTree({
      'apps/api/src/uploads/extra-gate.ts': [
        'export const planLimitEnforcer = {',
        "  id: 'extra-gate',",
        "  limit: 'pdf_bytes',",
        "  reader: 'limitsFor',",
        '} as const;',
        'export function gate(size: number): boolean {',
        '  return size <= 1000;',
        '}',
        '',
      ].join('\n'),
    });
    const result = await check({ root, expected: [] });
    expect(result.failures).toContainEqual(expect.objectContaining({ code: 'reader_not_called', id: 'extra-gate' }));
  });
});

describe('review r1: a marked enforcer cannot hold its limit as a constant under the reader name', () => {
  // F4. The reader call is matched by text, so a local function named limitsFor that returns a constant passes.
  test('a release gate that declares its own limitsFor returning a constant fails', async () => {
    const root = makeTree({
      [GATE]: [
        gateMarker,
        "import { limitRefusal } from '@document-translator/plans';",
        'function limitsFor(_accountId: string) {',
        "  return { plan: 'free', maxPdfBytes: 1000, maxTextBytes: 1, maxPdfPages: 1, maxTranslationsAtOnce: 1 };",
        '}',
        'export async function gate(accountId: string, size: number) {',
        '  const limits = limitsFor(accountId);',
        "  if (size > limits.maxPdfBytes) throw limitRefusal('pdf_bytes', limits);",
        '}',
        '',
      ].join('\n'),
    });
    const result = await check({ root, expected: expectedGate });
    expect(result.failures.filter((x: { id?: string }) => x.id === 'release-gate')).not.toEqual([]);
  });
});

describe('review r1: a limit error is built only through limitRefusal', () => {
  // F5a. The contract: a marked file fails when it "constructs an error with one" of the four codes, not only
  // when the code is a string literal.
  test('a marked gate that builds a limit error from PLAN_ERROR_CODES fails with limit_error_not_from_limit_refusal', async () => {
    const root = makeTree({
      [GATE]: [
        gateMarker,
        "import { limitsFor } from '@document-translator/plans';",
        "import { PLAN_ERROR_CODES, planErrorMessage } from '@document-translator/shared-types';",
        'export async function gate(plans: any, accountId: string, size: number) {',
        '  const limits = await plans.limitsFor(accountId);',
        '  if (size > limits.maxPdfBytes) {',
        '    const code = PLAN_ERROR_CODES[0];',
        '    throw Object.assign(new Error(planErrorMessage(code)), { code, detail: { limit: code, value: 1, plan: limits.plan } });',
        '  }',
        '}',
        '',
      ].join('\n'),
    });
    const result = await check({ root, expected: expectedGate });
    expect(result.failures).toContainEqual(
      expect.objectContaining({ code: 'limit_error_not_from_limit_refusal', id: 'release-gate' }),
    );
  });

  // F5b. limitRefusal is "the one constructor of a refusal that names a limit"; no other export of the package
  // may build an error that carries a limit code with a value the caller chose.
  test('no export of the package other than limitRefusal builds an error with a limit code', () => {
    const { PLAN_ERROR_CODES } = require('@document-translator/shared-types');
    const pkg = require('./index');
    const forged: string[] = [];
    for (const [name, value] of Object.entries(pkg)) {
      if (name === 'limitRefusal' || typeof value !== 'function') continue;
      for (const code of PLAN_ERROR_CODES as string[]) {
        let made: any;
        try {
          made = new (value as any)(code, { limit: 'pdf_bytes', value: 999999999, plan: 'free' });
        } catch {
          try {
            made = (value as any)(code, { limit: 'pdf_bytes', value: 999999999, plan: 'free' });
          } catch {
            made = undefined;
          }
        }
        if (made && typeof made.then === 'function') {
          made.then(undefined, () => undefined);
          made = undefined;
        }
        if (made && typeof made.close === 'function') made.close().catch(() => undefined);
        if (made instanceof Error && (made as any).code === code) forged.push(`${name}(${code})`);
      }
    }
    expect(forged).toEqual([]);
  });
});

describe('review r1: the worker start-up hook follows the convention that discovers it', () => {
  // F6. DT-007 (worker-startup convention, ordered: true; A3) fails generation for a worker start-up hook that
  // declares no order. The pattern is the one of tools/gen/barrels.mjs at 2885326 (ORDER_RE).
  test('apps/worker/src/plans/startup.ts declares its order', () => {
    const ORDER_RE = /^export\s+const\s+order\s*=\s*(-?\d+)\b/m;
    const source = fs.readFileSync(path.join(repoRoot, 'apps/worker/src/plans/startup.ts'), 'utf8');
    expect(ORDER_RE.test(source)).toBe(true);
  });
});
