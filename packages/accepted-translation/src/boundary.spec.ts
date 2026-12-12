import { describe, expect, it } from '@jest/globals';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as documentModel from '@document-translator/document-model';

const repoRoot = path.resolve(__dirname, '../../..');
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.next', 'coverage', 'wt']);
// The raw write entry point of the document model, by every spelling that can reach it.
const RAW_ATTACH = /(?:from|require\(|import\()\s*['"][^'"]*document-model\/(?:unchecked|src\/unchecked|src\/translation)['"]/;
const ONLY_IMPORTER = 'packages/accepted-translation/src/accepted-translation.ts';

function productionFiles(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) productionFiles(path.join(dir, entry.name), out);
    } else if (/\.(?:ts|tsx|js|mjs|cjs)$/.test(entry.name) && !/\.(?:spec|test|int\.spec)\.[a-z]+$/.test(entry.name) && entry.name !== 'test-support.ts') {
      out.push(path.join(dir, entry.name));
    }
  }
  return out;
}

describe('a translation enters a document only as an AcceptedTranslation', () => {
  it('does not export the raw attachTranslation from the main entry of the document model', () => {
    expect(Object.keys(documentModel)).not.toContain('attachTranslation');
    expect((documentModel as Record<string, unknown>).attachTranslation).toBeUndefined();
  });

  it('exports it only from the unchecked subpath, which the package manifest names', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages/document-model/package.json'), 'utf8')) as { exports: Record<string, string> };
    expect(Object.keys(manifest.exports).sort()).toEqual(['.', './unchecked']);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const unchecked = require('@document-translator/document-model/unchecked') as Record<string, unknown>;
    expect(typeof unchecked.attachTranslation).toBe('function');
  });

  it('is imported by no production file but attachAccepted of this package', () => {
    const files = [...productionFiles(path.join(repoRoot, 'packages')), ...productionFiles(path.join(repoRoot, 'apps')), ...productionFiles(path.join(repoRoot, 'services'))];
    expect(files.some((f) => f.endsWith('accepted-translation.ts'))).toBe(true);
    const importers = files.filter((file) => RAW_ATTACH.test(fs.readFileSync(file, 'utf8'))).map((file) => path.relative(repoRoot, file));
    expect(importers).toEqual([ONLY_IMPORTER]);
  });
});
