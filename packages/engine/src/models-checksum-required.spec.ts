// Conductor decision: modelsChecksum is a required option, so an adapter can never report "unpinned".
// The check compiles a small fixture against the real sources with the package tsconfig, in memory.
import { dirname, join } from 'node:path';
import ts from 'typescript';

const SRC = __dirname;
const PACKAGE = dirname(SRC);
const FIXTURE = join(SRC, 'models-checksum-fixture.ts');
const WITH = 'withChecksum';
const WITHOUT = 'withoutChecksum';
const FIXTURE_TEXT = [
  "import { createEngineAdapter } from './index';",
  `const ${WITH} = createEngineAdapter({`,
  "  baseUrl: 'http://127.0.0.1:1',",
  "  imageDigest: 'sha256:' + 'a'.repeat(64),",
  "  modelsChecksum: 'b'.repeat(64),",
  '  timeoutMs: 1000,',
  '  retries: 1,',
  '});',
  `const ${WITHOUT} = createEngineAdapter({`,
  "  baseUrl: 'http://127.0.0.1:1',",
  "  imageDigest: 'sha256:' + 'a'.repeat(64),",
  '  timeoutMs: 1000,',
  '  retries: 1,',
  '});',
  `export { ${WITH}, ${WITHOUT} };`,
  '',
].join('\n');

function compileFixture(): { diagnostics: ts.Diagnostic[]; fixture: ts.SourceFile } {
  const read = ts.readConfigFile(join(PACKAGE, 'tsconfig.json'), ts.sys.readFile);
  if (read.error) throw new Error(ts.flattenDiagnosticMessageText(read.error.messageText, '\n'));
  const parsed = ts.parseJsonConfigFileContent(read.config, ts.sys, PACKAGE);
  const options: ts.CompilerOptions = { ...parsed.options, noEmit: true };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, ...rest) =>
    name === FIXTURE
      ? ts.createSourceFile(name, FIXTURE_TEXT, languageVersion, true)
      : original(name, languageVersion, ...rest);
  const fileExists = host.fileExists.bind(host);
  host.fileExists = (name) => name === FIXTURE || fileExists(name);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => (name === FIXTURE ? FIXTURE_TEXT : readFile(name));
  const program = ts.createProgram({ rootNames: [FIXTURE], options, host });
  const fixture = program.getSourceFile(FIXTURE);
  if (!fixture) throw new Error('the fixture was not part of the program');
  const diagnostics = [
    ...program.getSyntacticDiagnostics(fixture),
    ...program.getSemanticDiagnostics(fixture),
  ];
  return { diagnostics, fixture };
}

describe('modelsChecksum is required to build an adapter', () => {
  let result: ReturnType<typeof compileFixture>;
  const lineOf = (d: ts.Diagnostic): number =>
    result.fixture.getLineAndCharacterOfPosition(d.start ?? 0).line + 1;
  const textOf = (d: ts.Diagnostic): string => ts.flattenDiagnosticMessageText(d.messageText, '\n');

  beforeAll(() => {
    result = compileFixture();
  }, 90_000);

  it('resolves every import of the fixture, so a failure below is not a missing module', () => {
    const unresolved = result.diagnostics.filter((d) => [2307, 2792, 2305, 2724, 2614].includes(d.code));
    expect(unresolved.map(textOf)).toEqual([]);
  });

  it('compiles the adapter that passes a checksum without a diagnostic', () => {
    const withChecksum = FIXTURE_TEXT.split('\n').findIndex((l) => l.includes(`const ${WITH}`)) + 1;
    const withoutChecksum = FIXTURE_TEXT.split('\n').findIndex((l) => l.includes(`const ${WITHOUT}`)) + 1;
    const onFirst = result.diagnostics.filter((d) => lineOf(d) >= withChecksum && lineOf(d) < withoutChecksum);
    expect(onFirst.map(textOf)).toEqual([]);
  });

  it('does not compile the adapter built without modelsChecksum, and names the option', () => {
    const withoutChecksum = FIXTURE_TEXT.split('\n').findIndex((l) => l.includes(`const ${WITHOUT}`)) + 1;
    const onSecond = result.diagnostics.filter((d) => lineOf(d) >= withoutChecksum);
    expect(onSecond).toHaveLength(1);
    expect(textOf(onSecond[0] as ts.Diagnostic)).toContain('modelsChecksum');
  });
});
