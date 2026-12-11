import path from 'node:path';
import ts from 'typescript';

// Review lane j restart v3, round 1 (rv/j-telemetry-v3-r1.md).
//
// RV3-4, the TYPE half of the message registry (the choke point every `msg` crosses: J5 writes a
// `msg` only when it is registered). JR2: texts with no error class are registered with
// `defineMessages([...] as const)`, i.e. fixed LITERALS. The signature
// `<const T extends readonly string[]>` accepts any string, so a text built at run time (user
// data, an env value) is registered, becomes "fixed", and is written.
//
// RV3-5 (false green): ts-jest runs transpile-only here (tsconfig.base `isolatedModules: true`),
// so a `@ts-expect-error` row in a jest file is never type-checked (j-v3-app-error-types.test.ts:
// its J4 mutation `constructor(message: string)` stays green, 140/140). These rows therefore
// type-check a snippet with the TypeScript compiler itself, under the package tsconfig.

const SRC = __dirname;

function typeErrors(code: string): string[] {
  const configPath = path.join(SRC, '..', 'tsconfig.json');
  const config = ts.readConfigFile(configPath, (p) => ts.sys.readFile(p));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath));
  const file = path.join(SRC, '__rvj3_probe__.ts');
  const options = { ...parsed.options, noEmit: true, isolatedModules: false };
  const host = ts.createCompilerHost(options);
  const read = host.readFile.bind(host);
  const exists = host.fileExists.bind(host);
  const getSource = host.getSourceFile.bind(host);
  host.readFile = (p) => (p === file ? code : read(p));
  host.fileExists = (p) => p === file || exists(p);
  host.getSourceFile = (p, lang, onError, create) =>
    p === file ? ts.createSourceFile(p, code, lang) : getSource(p, lang, onError, create);
  const program = ts.createProgram([file], options, host);
  return ts
    .getPreEmitDiagnostics(program, program.getSourceFile(file))
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n'));
}

describe('RV3-4 defineMessages registers literals only (checked by the compiler)', () => {
  it('the probe is real: a literal compiles, a wrong argument type does not', () => {
    expect(
      typeErrors(`import { defineMessages } from './index';\ndefineMessages(['ok'] as const);\n`),
    ).toEqual([]);
    expect(
      typeErrors(`import { defineMessages } from './index';\ndefineMessages([1]);\n`).length,
    ).toBeGreaterThan(0);
  });

  it('the J4 constructor rule is a real type error (what j-v3-app-error-types claims)', () => {
    const code =
      `import { AppError } from './index';\n` +
      `class I extends AppError { static override readonly message = 'i'; readonly code = 'I';\n` +
      `  constructor(who: string) { super(\`no account for \${who}\`); } }\nvoid I;\n`;
    expect(typeErrors(code).length).toBeGreaterThan(0);
  });

  it.each([
    ['a template with run-time data', 'defineMessages([`no account for ${who}`]);'],
    ['a plain string', 'defineMessages([String(who)]);'],
    ['a string variable', 'const t: string = who; defineMessages([t]);'],
  ])('%s is a type error', (_name, call) => {
    const code =
      `import { defineMessages } from './index';\n` +
      `const who: string = process.env.WHO ?? 'victim@example.test';\n${call}\n`;
    expect(typeErrors(code)).not.toEqual([]);
  });
});
