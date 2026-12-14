import path from 'node:path';
import { ESLint, type Linter } from 'eslint';

// Restart v2 (specs/j-v2.md), rule T4: log messages are string literals. An ESLint rule
// (tools/eslint-rules) rejects template literals, concatenation and a non-literal first
// string argument in logger calls, in app and package source. Lint is feedback; T3 is the
// guarantee for values.
//
// The rule's id is the coder's choice, so this suite decides on the ESLint RESULT without
// naming it: a snippet is rejected when linting it yields an error-severity message with a
// rule id that the matching CONTROL snippet (same file, same imports, a literal message) does
// not yield. Each offender row therefore fails when the rule is absent and also when the rule
// is switched off for that directory (apps/api, apps/worker, packages/*).

const ROOT = path.resolve(__dirname, '../../..');

async function lint(filePath: string, code: string): Promise<Linter.LintMessage[]> {
  // The nearest eslint.config.mjs of the file decides (what `eslint` run inside each project sees).
  const eslint = new ESLint({ cwd: ROOT });
  const [result] = await eslint.lintText(code, { filePath: path.join(ROOT, filePath) });
  return result?.messages ?? [];
}

const errorRules = (messages: Linter.LintMessage[]): Set<string> =>
  new Set(messages.filter((m) => m.severity === 2 && m.ruleId).map((m) => m.ruleId as string));

const HEAD =
  "import { createLogger } from '@document-translator/logger';\n" +
  "const logger = createLogger({ name: 'x' });\n" +
  'export function run(user: string, err: Error, n: number): void {\n' +
  '  void [user, err, n]; // every parameter is used, so no-unused-vars never differs between rows\n';
const TAIL = '\n}\n';
const wrap = (call: string): string => `${HEAD}  ${call}${TAIL}`;

const CONTROL = wrap("logger.info({ n }, 'literal message');");

const OFFENDERS: ReadonlyArray<readonly [string, string]> = [
  ['template literal with an expression', 'logger.info(`hello ${user}`);'],
  ['template literal after a fields object', 'logger.info({ n }, `hello ${user}`);'],
  ['string concatenation', "logger.info('hello ' + user);"],
  ['concatenation after a fields object', "logger.error({ n }, 'failed: ' + err.message);"],
  ['a variable as the message', 'logger.warn(user);'],
  ['a member expression as the message', 'logger.error(err.message);'],
  ['a call result as the message', 'logger.info(String(n));'],
  ['a variable after a fields object', 'logger.info({ n }, user);'],
  ['fatal with a template literal', 'logger.fatal({ err }, `fatal ${err.message}`);'],
  ['debug with concatenation', "logger.debug('v=' + n);"],
];

const FILES = [
  'apps/api/src/example-t4.ts',
  'apps/worker/src/example-t4.ts',
  'packages/telemetry/src/example-t4.ts',
  'packages/logger/src/example-t4.ts',
];

describe.each(FILES)('T4 in %s', (file) => {
  it('control: a literal message adds no error beyond the file baseline', async () => {
    const baseline = errorRules(await lint(file, CONTROL));
    expect([...baseline].filter((r) => /log|literal|message/i.test(r))).toEqual([]);
  });

  it.each(OFFENDERS)('rejects %s', async (_name, call) => {
    const baseline = errorRules(await lint(file, CONTROL));
    const found = errorRules(await lint(file, wrap(call)));
    const added = [...found].filter((rule) => !baseline.has(rule));
    expect(added.length).toBeGreaterThan(0);
  });
});

describe('T4: the rule is about logger calls, not every call', () => {
  it('does not flag a template literal passed to a non-logger function', async () => {
    const file = 'apps/api/src/example-t4.ts';
    const baseline = errorRules(await lint(file, CONTROL));
    const found = errorRules(
      await lint(
        file,
        `${HEAD}  logger.info('ok');\n  const label = \`user-\${user}\`;\n  console.log(label);\n  JSON.parse(\`{"a":\${n}}\`);${TAIL}`,
      ),
    );
    // only rules the baseline lacks count; console.log may itself be flagged by no-console elsewhere
    const added = [...found].filter((rule) => !baseline.has(rule) && rule !== 'no-console');
    expect(added).toEqual([]);
  });
});
