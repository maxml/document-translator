import { describe, expect, it } from '@jest/globals';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '..');
const ALLOWED = new Set(['@document-translator/document-model', '@document-translator/document-model/unchecked','@document-translator/config']);

describe('package dependencies', () => {
  it('imports only the document model and the config package, never an engine, memo, queue or provider package', () => {
    const files = fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.ts') && !/\.spec\.ts$/.test(f) && f !== 'test-support.ts');
    expect(files).toContain('accepted-translation.ts');
    const bad: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(path.join(root, 'src', file), 'utf8');
      for (const m of source.matchAll(/(?:from|require\()\s*['"]([^'"]+)['"]/g)) {
        const spec = m[1]!;
        if (!spec.startsWith('.') && !spec.startsWith('node:') && !ALLOWED.has(spec)) bad.push(`${file}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
    // The built package loads these two from its own dependencies in the pruned runtime image; nothing else may be declared.
    expect(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).sort()).toEqual(['@document-translator/config', '@document-translator/document-model']);
  });
});
