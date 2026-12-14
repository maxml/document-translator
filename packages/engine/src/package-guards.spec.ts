import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import * as api from './index';

const SKIPPED_DIRS = new Set(['testing', 'fixtures']);
const ENGINE_NAMES =
  /deepl|google|azure|amazon|mymemory|lara\b|lingva|openai|anthropic|argos|bergamot|opus|nllb|gemini|yandex|baidu/i;
const TIMER_CALLS = [
  /setTimeout\([^;]*,\s*\d[\d_]*\s*\)/g,
  /AbortSignal\.timeout\(\s*\d[\d_]*/g,
];
const CATCH_ECHO = /catch\s*(\([^)]*\))?\s*\{[^}]*text\s*:\s*input\.text/s;

type Source = { file: string; text: string };

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : walk(full);
    return [full];
  });
}

function implementationFiles(): string[] {
  return walk(__dirname).filter(
    (file) => file.endsWith('.ts') && !file.endsWith('.spec.ts') && !file.endsWith('.d.ts'),
  );
}

function scanned(): Source[] {
  const files = implementationFiles();
  expect(files.length).toBeGreaterThan(0);
  expect(files.map((file) => basename(file))).toContain('index.ts');
  return files.map((file) => ({ file, text: readFileSync(file, 'utf8') }));
}

function offending(re: RegExp): string[] {
  return scanned()
    .filter((s) => re.test(s.text))
    .map((s) => s.file);
}

function timerViolations(text: string): string[] {
  const healthy = /health/i.test(text);
  const calls = TIMER_CALLS.flatMap((re) => [...text.matchAll(re)].map((m) => m[0]));
  return calls.filter((call) => {
    const literal = /(\d[\d_]*)\s*\)?$/.exec(call)?.[1] ?? '';
    return !(healthy && /^30_?000$/.test(literal));
  });
}

describe('the engine package keeps to the ticket', () => {
  it('finds implementation files including index.ts', () => {
    scanned();
  });

  it('exports the public surface', () => {
    expect(typeof api.createEngineAdapter).toBe('function');
    expect(typeof api.createFakeEngine).toBe('function');
    expect(typeof api.EngineError).toBe('function');
    expect(api.EngineError.prototype).toBeInstanceOf(Error);
    expect(Number.isInteger(api.MIN_DETECT_LENGTH)).toBe(true);
    expect(api.MIN_DETECT_LENGTH).toBeGreaterThan(0);
  });

  it('names no second engine and no hosted service', () => {
    expect(offending(ENGINE_NAMES)).toEqual([]);
  });

  it('reaches no host of its own and reads no process.env', () => {
    expect(offending(/['"`]https?:\/\//)).toEqual([]);
    expect(offending(/process\.env/)).toEqual([]);
  });

  it('holds no timer default', () => {
    const bad = scanned().filter((s) => timerViolations(s.text).length > 0);
    expect(bad.map((s) => s.file)).toEqual([]);
  });

  it('applies the timer rule correctly', () => {
    expect(timerViolations('setTimeout(fn, 5000);')).toHaveLength(1);
    expect(timerViolations('// health\nsetTimeout(fn, 30_000);')).toEqual([]);
    expect(timerViolations('setTimeout(fn, 30_000);')).toHaveLength(1);
  });

  it('does not return source text as a translation on failure', () => {
    expect(offending(CATCH_ECHO)).toEqual([]);
  });

  it('keeps the fake in the package but not in the adapter', () => {
    expect(api.createFakeEngine).not.toBe(api.createEngineAdapter);
    const names = scanned().map((s) => basename(s.file));
    const found = names.filter((n) => n === 'fake.ts' || n === 'fake-engine.ts');
    expect(found.length > 0 ? 'present' : 'missing: fake.ts or fake-engine.ts').toBe('present');
  });
});
