import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findRawColors, scanPackage } from './raw-colors.ts';
import { expectBecause } from './test-support.ts';

const packageRoot = join(__dirname, '..');
const script = join(packageRoot, 'scripts', 'check-no-raw-colors.mjs');

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'ui-raw-colors-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

describe('findRawColors', () => {
  it('finds hex values of every length and the colour functions, with their line', () => {
    const found = findRawColors(
      [
        'const a = "#fff";',
        'const b = `#e0e0e0`;',
        'x: #ffffff29;',
        'y: rgb(0 0 0);',
        'z: rgba(1, 2, 3, .5);',
        'w: hsl(10 20% 30%);',
        'v: oklch(0.5 0.1 20);',
        'bg-[#242424]',
      ].join('\n'),
    );
    expect(found.map((item) => item.line)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('does not report a token reference, a framework colour keyword or a word that only looks like hex', () => {
    expect(
      findRawColors(
        'bg-page text-fg var(--color-page) transparent currentColor href="#main" #hashtag',
      ),
    ).toEqual([]);
  });
});

describe('ui:check-no-raw-colors', () => {
  it('fails on a raw colour in a component and names the file', () => {
    const root = fixture({
      'src/components/Button/Button.tsx': 'export const x = "bg-[#ffffff]";\n',
    });
    const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toContain('src/components/Button/Button.tsx');
  });

  it('fails on a raw colour in a stylesheet other than the generated one', () => {
    const root = fixture({ 'src/other.css': '.a { color: rgb(1 2 3); }\n' });
    expect(scanPackage(root).map((item) => item.file)).toEqual(['src/other.css']);
  });

  it('allows raw colours in the tokens file, the generated stylesheet, the specs and the font files', () => {
    const root = fixture({
      'src/tokens/tokens.ts': 'export const c = "#242424";\n',
      'src/styles.css': ':root { --color-page: #242424; }\n',
      'src/tokens.spec.ts': 'expect(x).toBe("#242424");\n',
      'fonts/readme.txt': '#242424\n',
      'node_modules/x/index.js': 'rgb(1,2,3)\n',
    });
    expect(scanPackage(root)).toEqual([]);
    const result = spawnSync(process.execPath, [script, root], { encoding: 'utf8' });
    expect(result.status).toBe(0);
  });

  it('exits 0 on packages/ui', () => {
    const result = spawnSync(process.execPath, [script], { cwd: packageRoot, encoding: 'utf8' });
    expectBecause(result.status, result.stdout + result.stderr).toBe(0);
  });
});
