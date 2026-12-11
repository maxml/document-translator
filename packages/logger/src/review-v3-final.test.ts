import path from 'node:path';
import ts from 'typescript';

// Review lane j, final close-out (rv/j-telemetry-v3-r3.md, final section), finding F2: what the
// RV3R3-1 fix moved. `name` is closed in the field registry by `defineNames`, a NEW registration
// door. The message door (`defineMessages`) refuses run-time text by its type (U4, `Literals<T>`)
// and by a repo scan; `defineNames<const T extends readonly string[]>(names: T)` takes any string,
// so `defineNames([job.name])` makes every producer-chosen job name (a PAT included) "registered"
// and the closed field is open again. The property at the choke point (the type of the door): a
// run-time text is a type error. Checked by the compiler itself (ts-jest runs transpile-only).

const SRC = __dirname;

function typeErrors(code: string): string[] {
  const configPath = path.join(SRC, '..', 'tsconfig.json');
  const config = ts.readConfigFile(configPath, (p) => ts.sys.readFile(p));
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath));
  const file = path.join(SRC, '__rvj3_final_probe__.ts');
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

describe('final F2: defineNames registers literals only (as defineMessages does, U4)', () => {
  it('the probe is real: a literal compiles, and defineMessages refuses run-time text', () => {
    expect(
      typeErrors(`import { defineNames } from './index';\ndefineNames(['report'] as const);\n`),
    ).toEqual([]);
    expect(
      typeErrors(
        `import { defineMessages } from './index';\nconst w: string = 'x';\ndefineMessages([w]);\n`,
      ).length,
    ).toBeGreaterThan(0);
  });

  it.each([
    ['a job name from the queue', 'defineNames([job.name]);'],
    ['a template with run-time data', 'defineNames([`job ${job.name}`]);'],
  ])('%s is a type error', (_n, call) => {
    const code =
      `import { defineNames } from './index';\n` +
      `const job: { name: string } = { name: process.env.JOB ?? 'x' };\n${call}\n`;
    expect(typeErrors(code)).not.toEqual([]);
  });
});
