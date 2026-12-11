import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { engineErrors } from './engine';

const codes = [
  'engine_unavailable',
  'engine_timeout',
  'engine_invalid_request',
  'engine_bad_output',
  'aborted',
  'unsupported_language_pair',
] as const;
const fragment = JSON.parse(readFileSync(resolve(__dirname, './engine.messages.json'), 'utf8'));
const root = resolve(__dirname, '../../../..');

function collectSourceFiles(directory: string): string[] {
  const files: string[] = [];
  const visit = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (entry.name !== 'testing' && entry.name !== 'fixtures') {
          visit(resolve(current, entry.name));
        }
      } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) {
        files.push(resolve(current, entry.name));
      }
    }
  };
  visit(directory);
  return files;
}

describe('the engine error set is closed and every code has a message', () => {
  it('contains exactly the expected codes with client or server error statuses', () => {
    const keys = Object.keys(engineErrors);
    expect(keys.sort()).toEqual([...codes].sort());
    for (const { status } of Object.values(engineErrors)) {
      expect(Number.isInteger(status)).toBe(true);
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThan(600);
    }
  });

  it('uses valid error code names', () => {
    for (const code of Object.keys(engineErrors)) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/);
    }
  });

  it('has exactly one complete, unique message entry for each code', () => {
    const fragmentKeys = Object.keys(fragment);
    expect(fragmentKeys.sort()).toEqual(Object.keys(engineErrors).sort());
    for (const code of fragmentKeys) {
      const entry = fragment[code];
      expect(typeof entry.message).toBe('string');
      expect(entry.message.trim().length).toBeGreaterThan(0);
      expect(typeof entry.next_step).toBe('string');
      expect(entry.next_step.trim().length).toBeGreaterThan(0);
    }
    const messages = Object.values(fragment).map((entry: { message: string }) => entry.message);
    expect(new Set(messages).size).toBe(messages.length);
  });

  it('has every engine code in the committed messages table', () => {
    const table = JSON.parse(readFileSync(resolve(root, 'docs/design/messages.json'), 'utf8'));
    for (const code of Object.keys(engineErrors)) {
      const entry = table.codes[code];
      expect(entry.origin).toBe('fragment');
      expect(entry.source).toBe('packages/shared-types/src/errors/engine.messages.json');
      expect(entry.message).toBe(fragment[code].message);
      expect(entry.next_step).toBe(fragment[code].next_step);
    }
  });

  it('accepts the catalogue in the messages generator', () => {
    const result = spawnSync(
      process.execPath,
      ['tools/gen/messages.mjs', '--check'],
      {
        cwd: root,
        encoding: 'utf8',
        env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' },
      },
    );
    expect(result.status).toBe(0);
  });

  it('uses only closed-set codes in engine adapter source files', () => {
    const files = collectSourceFiles(resolve(root, 'packages/engine/src'));
    expect(files.length).toBeGreaterThan(0);
    const codeSet: ReadonlySet<string> = new Set(codes);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const expression = /new EngineError\(\s*'([a-z_]+)'/g;
      let match: RegExpExecArray | null;
      while ((match = expression.exec(text)) !== null) {
        expect(codeSet.has(match[1])).toBe(true);
      }
    }
  });
});
