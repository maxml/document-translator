import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Cases of the marker reader and the reader-call rule, driven through the surface check (the only caller).
const roots: string[] = [];
const FILE = 'apps/api/src/uploads/release-gate.ts';
const expected = [{ id: 'release-gate', ticket: 'DT-045', limit: 'pdf_bytes', reader: 'limitsFor' }];

async function run(source: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt078-marker-'));
  roots.push(root);
  fs.mkdirSync(path.dirname(path.join(root, FILE)), { recursive: true });
  fs.writeFileSync(path.join(root, FILE), source);
  return require('./surface').checkPlanLimitSurface({ root, expected });
}
afterAll(() => roots.forEach((r) => fs.rmSync(r, { recursive: true, force: true })));

const call = "import { limitsFor } from '@document-translator/plans';\nexport const g = (id: string) => limitsFor(id);\n";
const codes = (r: { failures: Array<{ code: string }> }) => r.failures.map((f) => f.code);

describe('the marker is read in any layout and an unreadable one is a failure', () => {
  test.each([
    ['multi-line with a trailing comma', "export const planLimitEnforcer = {\n  id: 'release-gate',\n  limit: 'pdf_bytes',\n  reader: 'limitsFor',\n} as const;\n"],
    ['double quotes and another key order', 'export const planLimitEnforcer = { reader: "limitsFor", id: "release-gate", limit: "pdf_bytes" } as const;\n'],
  ])('%s is found', async (_label, marker) => {
    const r = await run(marker + call);
    expect(r.failures).toEqual([]);
    expect(r.found).toEqual([{ id: 'release-gate', file: FILE }]);
  });

  test.each([
    ['a value that is not a literal', "export const planLimitEnforcer = { id: 'release-gate', limit: 'pdf_bytes', reader: READER } as const;\n"],
    ['an extra property', "export const planLimitEnforcer = { id: 'release-gate', limit: 'pdf_bytes', reader: 'limitsFor', x: 'y' } as const;\n"],
    ['a missing as const', "export const planLimitEnforcer = { id: 'release-gate', limit: 'pdf_bytes', reader: 'limitsFor' };\n"],
    ['a type annotation', "export const planLimitEnforcer: object = { id: 'release-gate', limit: 'pdf_bytes', reader: 'limitsFor' } as const;\n"],
  ])('%s fails as marker_unreadable', async (_label, marker) => {
    const r = await run(marker + call);
    expect(r.failures).toContainEqual({ code: 'marker_unreadable', file: FILE });
  });

  test('a commented example above the real marker does not hide it', async () => {
    const real = "export const planLimitEnforcer = { id: 'release-gate', limit: 'pdf_bytes', reader: 'limitsFor' } as const;\n";
    const r = await run(`// export const planLimitEnforcer = { id: 'x' };\n${real}${call}`);
    expect(r.found).toEqual([{ id: 'release-gate', file: FILE }]);
    expect(r.failures).toEqual([]);
  });
});

describe('only the plans reader counts as a call of the reader', () => {
  const marker = "export const planLimitEnforcer = { id: 'release-gate', limit: 'pdf_bytes', reader: 'limitsFor' } as const;\n";
  test.each([
    ['a local arrow function', 'const limitsFor = (_id: string) => ({ maxPdfBytes: 1 });\nexport const g = (id: string) => limitsFor(id);\n'],
    ['an object that declares the method', 'const plans = { limitsFor: (_id: string) => ({ maxPdfBytes: 1 }) };\nexport const g = (id: string) => plans.limitsFor(id);\n'],
    ['an import from another module', "import { limitsFor } from './my-limits';\nexport const g = (id: string) => limitsFor(id);\n"],
    ['a type-only import', "import type { limitsFor } from '@document-translator/plans';\nexport const g = (id: string) => limitsFor(id);\n"],
  ])('%s is not a call of the reader', async (_label, body) => {
    expect(codes(await run(marker + body))).toContain('reader_not_called');
  });

  test('a member call on a Plans value is a call of the reader', async () => {
    const ok = await run(marker + "import type { Plans } from '@document-translator/plans';\nexport const g = (plans: Plans, id: string) => plans.limitsFor(id);\n");
    expect(ok.failures).toEqual([]);
  });
});
