import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { startPlansFixture, seedPlan, type PlansFixture } from '../testing';

const SECOND = { maxPdfBytes: 7340032, maxTextBytes: 123456, maxPdfPages: 37, maxTranslationsAtOnce: 5 };

const cases: Array<[string, string, number, number]> = [
  ['pdf_bytes', 'pdf_size_limit', 7340032, 26214400],
  ['text_bytes', 'text_size_limit', 123456, 170000],
  ['pdf_pages', 'pdf_pages_limit', 37, 400],
  ['translations_at_once', 'translations_at_once_limit', 5, 2],
];

const MARKED_FILE = 'apps/api/src/uploads/release-gate.ts';
const expected = [{ id: 'release-gate', ticket: 'DT-045', limit: 'pdf_bytes', reader: 'limitsFor' }];

function enforcer(body: string): string {
  return (
    "export const planLimitEnforcer = { id: 'release-gate', limit: 'pdf_bytes', reader: 'limitsFor' } as const;\n" +
    "import { limitsFor, limitRefusal } from '@document-translator/plans';\n" +
    'export async function gate(accountId: string, size: number) {\n' +
    `${body}\n` +
    '}\n'
  );
}

describe("each of the four refusals built for an account on a second plan carries the limit's name and the value of that plan, and a fixture enforcer that throws its own error fails the surface check", () => {
  let f: PlansFixture;
  let accountS: string;
  let accountF: string;
  const roots: string[] = [];

  beforeAll(async () => {
    f = await startPlansFixture();
    await seedPlan(f.admin, 'second', SECOND);
    accountS = await f.newAccount('second');
    accountF = await f.newAccount();
  });

  afterAll(async () => {
    await f?.stop();
    for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
  });

  function makeTree(files: Record<string, string>): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt078-'));
    roots.push(root);
    for (const [rel, text] of Object.entries(files)) {
      const abs = path.join(root, rel);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, text);
    }
    return root;
  }

  async function check(body: string): Promise<any> {
    const { checkPlanLimitSurface } = require('./surface');
    const root = makeTree({ [MARKED_FILE]: enforcer(body) });
    return checkPlanLimitSurface({ root, expected });
  }

  describe('refusals built against the database', () => {
    test.each(cases)(
      'the refusal for %s on the second plan names the limit and the value of that plan',
      async (limit, code, secondValue) => {
        const { limitRefusal } = require('../src');
        const limits = await f.plans.limitsFor(accountS);
        const err = limitRefusal(limit, limits);
        expect(err instanceof Error).toBe(true);
        expect(err.code).toBe(code);
        expect(err.detail).toEqual({ limit, value: secondValue, plan: 'second' });
      },
    );

    test.each(cases)(
      'the refusal for %s on the free plan carries the free value',
      async (limit, code, _secondValue, freeValue) => {
        const { limitRefusal } = require('../src');
        const limits = await f.plans.limitsFor(accountF);
        const err = limitRefusal(limit, limits);
        expect(err instanceof Error).toBe(true);
        expect(err.code).toBe(code);
        expect(err.detail).toEqual({ limit, value: freeValue, plan: 'free' });
      },
    );

    test.each(['nonsense', '', 'pdf_size_limit', 'pdf-bytes'])(
      'a name that is not one of the four limits is refused: %j',
      async (name) => {
        const { limitRefusal } = require('../src');
        const limits = await f.plans.limitsFor(accountS);
        expect(() => limitRefusal(name, limits)).toThrow();
      },
    );

    test('the codes and messages are one catalogue', async () => {
      const { limitRefusal } = require('../src');
      const { PLAN_ERROR_CODES, planErrorMessage } = require('@document-translator/shared-types');
      expect(PLAN_ERROR_CODES).toEqual([
        'pdf_size_limit',
        'text_size_limit',
        'pdf_pages_limit',
        'translations_at_once_limit',
      ]);
      const file = path.resolve(__dirname, '../../shared-types/src/errors/plans.messages.json');
      const catalogue = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(Object.keys(catalogue).sort()).toEqual(
        ['pdf_pages_limit', 'pdf_size_limit', 'text_size_limit', 'translations_at_once_limit'],
      );
      for (const entry of Object.values(catalogue) as Array<{ message: unknown; next_step: unknown }>) {
        expect(Object.keys(entry).sort()).toEqual(['message', 'next_step']);
        expect(typeof entry.message).toBe('string');
        expect((entry.message as string).trim().length).toBeGreaterThan(0);
        expect(typeof entry.next_step).toBe('string');
        expect((entry.next_step as string).trim().length).toBeGreaterThan(0);
        expect(entry.next_step).not.toBe(entry.message);
      }
      const limits = await f.plans.limitsFor(accountS);
      for (const [limit, code] of cases) {
        const err = limitRefusal(limit, limits);
        expect(typeof err.message).toBe('string');
        expect(err.message.length).toBeGreaterThan(0);
        expect(err.message).toBe(planErrorMessage(code));
      }
    });

    test('the refusal of admitJob is the one limitRefusal builds', async () => {
      const full = await f.newAccount('second');
      const filler = await f.appClient();
      for (let i = 0; i < 5; i += 1) await f.insertJobRow(filler, full);
      const err: any = await f.admitAndInsert(await f.appClient(), full).then(
        () => null,
        (e: unknown) => e,
      );
      expect(err).not.toBeNull();
      expect(err.code).toBe('translations_at_once_limit');
      expect(err.detail).toEqual({ limit: 'translations_at_once', value: 5, plan: 'second' });
    });
  });

  describe('refusals checked in fixture trees', () => {
    test('an enforcer that builds its refusal through limitRefusal passes', async () => {
      const result = await check(
        "const limits = await limitsFor(accountId);\nif (size > limits.maxPdfBytes) throw limitRefusal('pdf_bytes', limits);",
      );
      expect(result.failures).toEqual([]);
      expect(result.found).toEqual([{ id: 'release-gate', file: MARKED_FILE }]);
    });

    test.each([
      ['Object.assign with a code', "if (size > limits.maxPdfBytes) throw Object.assign(new Error('too large'), { code: 'pdf_size_limit' });"],
      ['an own error class', "if (size > limits.maxPdfBytes) throw new PlanError('pdf_size_limit', limits.maxPdfBytes);"],
      ['a returned error object', "if (size > limits.maxPdfBytes) return { error: 'translations_at_once_limit' };"],
    ])('an enforcer that raises a limit error another way fails by name: %s', async (_name, line) => {
      const result = await check(`const limits = await limitsFor(accountId);\n${line}`);
      expect(result.failures).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'limit_error_not_from_limit_refusal', id: 'release-gate', file: MARKED_FILE }),
        ]),
      );
    });

    test('a limit code in a comment of a marked file is not a failure', async () => {
      const result = await check(
        "// never throw pdf_size_limit by hand\nconst limits = await limitsFor(accountId);\nif (size > limits.maxPdfBytes) throw limitRefusal('pdf_bytes', limits);",
      );
      expect(result.failures).toEqual([]);
    });
  });
});
