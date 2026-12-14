import { describe, expect, it } from '@jest/globals';
import * as fs from 'node:fs';
import * as path from 'node:path';

const root = path.resolve(__dirname, '..');
const FORBIDDEN = /^(@nestjs\/|pg$|pg-|@prisma\/|prisma|@document-translator\/(db|formats)|.*(markdown|remark|unified|mdast|marked|pdf|srt|vtt|subtitle|mammoth|docx))/i;

describe('package dependencies', () => {
  it('imports no format library, database client or NestJS', () => {
    const files = fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.ts') && !/\.(int\.)?spec\.ts$/.test(f) && f !== 'test-support.ts');
    expect(files).toContain('document.ts');
    const bad: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(path.join(root, 'src', file), 'utf8');
      for (const m of source.matchAll(/(?:from|require\()\s*['"]([^'"]+)['"]/g)) {
        const spec = m[1]!;
        if (!spec.startsWith('.') && !spec.startsWith('node:') && !spec.startsWith('@jest/')) bad.push(`${file}: ${spec}`);
        else if (FORBIDDEN.test(spec)) bad.push(`${file}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>;
    expect(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })).toEqual([]);
    expect(FORBIDDEN.test('@nestjs/common')).toBe(true);
    expect(FORBIDDEN.test('remark')).toBe(true);
  });
});
