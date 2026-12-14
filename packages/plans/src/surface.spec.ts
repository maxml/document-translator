import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

function surface() {
  return require('./surface');
}
const check = (o) => surface().checkPlanLimitSurface(o);

const repoRoot = path.resolve(__dirname, '../../..');
const roots: string[] = [];

function makeTree(files: Record<string, string>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt078-'));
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

const expected = [
  { id: 'release-gate', ticket: 'DT-045', limit: 'pdf_bytes', reader: 'limitsFor' },
];
const GATE = 'apps/api/src/uploads/release-gate.ts';

function marker(reader = 'limitsFor', id = 'release-gate') {
  return `export const planLimitEnforcer = { id: '${id}', limit: 'pdf_bytes', reader: '${reader}' } as const;`;
}

function gate(bodyLines: string) {
  return [
    marker(),
    `import { limitsFor, limitRefusal } from '@document-translator/plans';`,
    `export async function gate(accountId: string, size: number) {`,
    bodyLines,
    `}`,
  ].join('\n');
}

describe('on the tree admitJob is found and every other expected enforcer is found or pending by its ticket; in fixture trees a marked release gate that compares with a constant fails by name, an unmarked route that calls limitsFor passes, a slice that exports a size cap fails, and an expected enforcer that is missing beside its ticket\'s decision fragment fails as missing', () => {
  test('the default list holds the five expected enforcers', () => {
    expect([...surface().EXPECTED_ENFORCERS].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'admit-job', ticket: 'DT-078', limit: 'translations_at_once', reader: 'limitsFor' },
      { id: 'http-edge-length', ticket: 'DT-055', limit: 'pdf_bytes', reader: 'limitsFor' },
      { id: 'page-check', ticket: 'DT-054', limit: 'pdf_pages', reader: 'limitsOfJob' },
      { id: 'release-gate', ticket: 'DT-045', limit: 'pdf_bytes', reader: 'limitsFor' },
      { id: 'submit-translation', ticket: 'DT-045', limit: 'translations_at_once', reader: 'limitsFor' },
    ]);
  });

  test('on the tree admitJob is found and the check passes', async () => {
    const result = await check({ root: repoRoot });
    expect(result.failures).toEqual([]);
    const admitJob = result.found.find((entry) => entry.id === 'admit-job');
    expect(admitJob).toBeDefined();
    expect(admitJob.file.startsWith('packages/plans/src/')).toBe(true);
    expect(admitJob.file.endsWith('.ts')).toBe(true);
    expect(result.found.every(({ file }) =>
      !file.endsWith('.spec.ts') && !file.endsWith('.test.ts') && !file.endsWith('test-helpers.ts'),
    )).toBe(true);
  });

  test.each([
    ['http-edge-length', 'DT-055'],
    ['release-gate', 'DT-045'],
    ['submit-translation', 'DT-045'],
    ['page-check', 'DT-054'],
  ])('every other expected enforcer is found or pending by its ticket: %s', async (id, ticket) => {
    const result = await check({ root: repoRoot });
    const found = result.found.filter((entry) => entry.id === id);
    const pending = result.pending.filter((entry) => entry.id === id);
    expect(found.length + pending.length).toBe(1);
    expect(found.length === 1 || pending.length === 1).toBe(true);
    expect(found.length === 0 || pending.length === 0).toBe(true);
    if (pending.length === 1) {
      expect(pending[0]).toEqual({ id, ticket });
      expect(fs.existsSync(path.join(repoRoot, 'docs/decisions', `${ticket}.md`))).toBe(false);
    }
  });

  test('a marked gate that calls limitsFor and builds its refusal through limitRefusal passes', async () => {
    const root = makeTree({
      [GATE]: gate("const limits = await limitsFor(accountId);\nif (size > limits.maxPdfBytes) throw limitRefusal('pdf_bytes', limits);"),
    });
    const result = await check({ root, expected });
    expect(result.failures).toEqual([]);
    expect(result.found).toEqual([{ id: 'release-gate', file: GATE }]);
    expect(result.pending).toEqual([]);
  });

  test.each([
    ['a constant', [
      `const MAX = 26214400;`,
      `if (size > MAX) throw limitRefusal('pdf_bytes', { plan: 'free', maxPdfBytes: MAX } as any);`,
    ].join('\n')],
    ['only a comment', [
      `// limitsFor(accountId) would be the right call`,
      `if (size > 26214400) throw limitRefusal('pdf_bytes', {} as any);`,
    ].join('\n')],
    ['only a string', [
      `const note = 'limitsFor(accountId)';`,
      `if (size > 26214400) throw limitRefusal('pdf_bytes', {} as any);`,
    ].join('\n')],
  ])('a marked gate that compares with a constant fails by name (%s)', async (_label, body) => {
    const root = makeTree({ [GATE]: gate(body) });
    const result = await check({ root, expected });
    expect(result.failures).toEqual(expect.arrayContaining([
      { code: 'reader_not_called', id: 'release-gate', file: GATE },
    ]));
  });

  test('a marker that names another reader than the expected one fails', async () => {
    const root = makeTree({
      [GATE]: `${marker('limitsOfJob')}\nimport { limitsOfJob } from '@document-translator/plans';\nexport const run = (id: string) => limitsOfJob(id);\n`,
    });
    const result = await check({ root, expected });
    expect(result.failures).toEqual(expect.arrayContaining([
      { code: 'wrong_reader', id: 'release-gate', file: GATE },
    ]));
  });

  test('a page-check marker must name limitsOfJob', async () => {
    const expectedPage = [
      { id: 'page-check', ticket: 'DT-054', limit: 'pdf_pages', reader: 'limitsOfJob' },
    ];
    const badRoot = makeTree({
      'apps/worker/src/page-check.ts': `export const planLimitEnforcer = { id: 'page-check', limit: 'pdf_pages', reader: 'limitsFor' } as const;\nimport { limitsFor } from '@document-translator/plans';\nexport const run = (id: string) => limitsFor(id);\n`,
    });
    const bad = await check({ root: badRoot, expected: expectedPage });
    expect(bad.failures).toEqual(expect.arrayContaining([
      { code: 'wrong_reader', id: 'page-check', file: 'apps/worker/src/page-check.ts' },
    ]));

    const goodRoot = makeTree({
      'apps/worker/src/page-check.ts': `export const planLimitEnforcer = { id: 'page-check', limit: 'pdf_pages', reader: 'limitsOfJob' } as const;\nimport { limitsOfJob } from '@document-translator/plans';\nexport const run = (id: string) => limitsOfJob(id);\n`,
    });
    const good = await check({ root: goodRoot, expected: expectedPage });
    expect(good.failures).toEqual([]);
  });

  test('an unmarked route that calls limitsFor passes', async () => {
    const root = makeTree({
      'apps/api/src/account-settings/route.ts': "import { limitsFor } from '@document-translator/plans';\nexport const route = async (id: string) => limitsFor(id);\n",
    });
    const result = await check({ root, expected: [] });
    expect(result.failures).toEqual([]);
    expect(result.found).toEqual([]);
  });

  test.each([
    'apps/api/src/uploads/release-gate.spec.ts',
    'apps/api/src/uploads/release-gate.test.ts',
    'apps/api/src/uploads/test-helpers.ts',
    'packages/plans/testing/index.ts',
    'node_modules/x/index.ts',
    'apps/api/node_modules/x/index.ts',
    'packages/x/dist/index.ts',
  ])('files outside the scan are ignored: %s', async (file) => {
    const root = makeTree({ [file]: gate('if (size > 1) throw new Error();') });
    const result = await check({ root, expected });
    expect(result.found).toEqual([]);
    expect(result.failures.some(({ code }) => code === 'reader_not_called')).toBe(false);
  });

  test('a slice that exports a size cap fails and a slice with only the two named ceilings passes', async () => {
    const badRoot = makeTree({
      'packages/config/src/slices/intake.ts': "import { defineSlice } from './slice';\nexport const intakeSlice = defineSlice({ MAX_PDF_BYTES: { comment: 'cap', parse: Number, local: '26214400' } });\n",
    });
    const bad = await check({ root: badRoot, expected: [] });
    expect(bad.failures).toEqual(expect.arrayContaining([
      { code: 'slice_exports_cap', file: 'packages/config/src/slices/intake.ts' },
    ]));

    const passRoot = makeTree({
      'packages/config/src/slices/edge.ts': 'export const PAGE_CEILING = 400;\nexport const TEXT_FILE_CEILING_BYTES = 170000;\n',
    });
    const pass = await check({ root: passRoot, expected: [] });
    expect(pass.failures).toEqual([]);
  });

  test.each([
    ['MAX_PAGES', 'sandbox.ts'],
    ['UPLOAD_SIZE', 'edge.ts'],
    ['JOBS_AT_ONCE', 'intake.ts'],
  ])('a slice variable containing %s fails', async (name, slice) => {
    const file = `packages/config/src/slices/${slice}`;
    const root = makeTree({ [file]: `export const ${name} = 1;\n` });
    const result = await check({ root, expected: [] });
    expect(result.failures).toEqual(expect.arrayContaining([
      { code: 'slice_exports_cap', file },
    ]));
  });

  test.each([
    'pdf_size_limit',
    'text_size_limit',
    'pdf_pages_limit',
    'translations_at_once_limit',
  ])('a marked enforcer cannot construct its own limit error: %s', async (code) => {
    const root = makeTree({
      [GATE]: gate(`const limits = await limitsFor(accountId);\nthrow new Error('${code}');`),
    });
    const result = await check({ root, expected });
    expect(result.failures).toEqual(expect.arrayContaining([
      { code: 'limit_error_not_from_limit_refusal', id: 'release-gate', file: GATE },
    ]));
  });

  test('an expected enforcer with no marker is pending while its ticket has no decision fragment', async () => {
    const root = makeTree({ 'docs/decisions/DT-001.md': '# fragment\n' });
    const result = await check({ root, expected });
    expect(result.failures).toEqual([]);
    expect(result.pending).toEqual([{ id: 'release-gate', ticket: 'DT-045' }]);
    expect(result.found).toEqual([]);
  });

  test('an expected enforcer with no marker fails as missing once its ticket has its decision fragment', async () => {
    const root = makeTree({ 'docs/decisions/DT-045.md': '# fragment\n' });
    const result = await check({ root, expected });
    expect(result.failures).toEqual([
      { code: 'expected_enforcer_missing', id: 'release-gate' },
    ]);
    expect(result.pending).toEqual([]);
  });

  test('a marker whose id is not expected is not a failure by itself', async () => {
    const root = makeTree({
      [GATE]: gate("const limits = await limitsFor(accountId);\nif (size > limits.maxPdfBytes) throw limitRefusal('pdf_bytes', limits);"),
      'apps/api/src/uploads/other-gate.ts': gate("const limits = await limitsFor(accountId);\nreturn limits;").replace(
        "id: 'release-gate'",
        "id: 'other-gate'",
      ),
    });
    const result = await check({ root, expected });
    expect(result.failures).toEqual([]);
  });
});
