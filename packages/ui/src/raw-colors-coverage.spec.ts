import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scanPackage } from './raw-colors.ts';

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'ui-raw-colors-coverage-'));
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

// Acceptance A4: a file of packages/ui that uses a raw colour value where a token exists fails and is named.
describe('ui:check-no-raw-colors on every file of the package', () => {
  it.each([
    [
      'a JSX component',
      'src/components/Badge/Badge.jsx',
      'export const Badge = () => <span style={{ color: "#ff1717" }} />;\n',
    ],
    [
      'a TypeScript module with a .mts extension',
      'src/theme.mts',
      'export const page = "#242424";\n',
    ],
    ['an SVG icon', 'src/icons/check.svg', '<svg><path fill="#41c87f" d="M0 0h1"/></svg>\n'],
    [
      'a named colour in a style prop',
      'src/components/Note/Note.tsx',
      'export const Note = () => <p style={{ color: "white", background: "black" }} />;\n',
    ],
  ])('names %s that holds a raw colour', (_label, path, content) => {
    const found = scanPackage(fixture({ [path]: content })).map((item) => item.file);
    expect(found).toContain(path);
  });
});
