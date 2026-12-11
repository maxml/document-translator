import type * as ts from 'typescript';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const compiler: typeof import('typescript') = require('typescript');

const root = path.resolve(__dirname, '../../..');
const indexPath = path.join(root, 'packages/ledger/src/index.ts');
const testingPath = path.join(root, 'packages/ledger/src/testing.ts');

function withoutExtension(filePath: string): string {
  return filePath.replace(/\.ts$/, '').replace(/\\/g, '/');
}

function typecheck(body: string): ts.Diagnostic[] {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-types-'));
  const fixturePath = path.join(directory, 'fixture.ts');

  try {
    const source = [
      `import { reserve, settle } from '${withoutExtension(indexPath)}';`,
      `import { makeFencedTx } from '${withoutExtension(testingPath)}';`,
      'declare const plain: Parameters<typeof makeFencedTx>[0];',
      'declare const input: any;',
      body,
    ].join('\n');

    fs.writeFileSync(fixturePath, source, 'utf8');
    const program = compiler.createProgram([fixturePath], {
      strict: true,
      noEmit: true,
      target: compiler.ScriptTarget.ES2022,
      module: compiler.ModuleKind.CommonJS,
      moduleResolution: compiler.ModuleResolutionKind.Node10,
      esModuleInterop: true,
      skipLibCheck: true,
      types: [],
    });

    return compiler.getPreEmitDiagnostics(program).filter(
      (diagnostic) => diagnostic.file?.fileName === fixturePath,
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

function expectArgumentTypeError(diagnostics: ts.Diagnostic[]): void {
  const hasArgumentTypeError = diagnostics.some(
    (diagnostic) =>
      diagnostic.category === compiler.DiagnosticCategory.Error &&
      diagnostic.code === 2345,
  );

  expect(hasArgumentTypeError).toBe(true);
}

jest.setTimeout(120000);

describe('FencedTx compile-time enforcement', () => {
  it('control: a fenced transaction compiles', () => {
    const diagnostics = typecheck(
      'void reserve(makeFencedTx(plain), input); void settle(makeFencedTx(plain), input, { prices: {} });',
    );

    expect(diagnostics).toHaveLength(0);
  });

  it('a plain transaction does not compile for reserve', () => {
    const diagnostics = typecheck('void reserve(plain, input);');

    expectArgumentTypeError(diagnostics);
  });

  it('a plain transaction does not compile for settle', () => {
    const diagnostics = typecheck(
      'void settle(plain, input, { prices: {} });',
    );

    expectArgumentTypeError(diagnostics);
  });

  it('a structurally similar object does not compile as a fenced transaction', () => {
    const diagnostics = typecheck(
      'const forged = { ...plain }; void reserve(forged, input);',
    );

    expectArgumentTypeError(diagnostics);
  });
});
