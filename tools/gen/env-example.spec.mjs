import { test, expect } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { cleanup, copyOfRepo, gen, read, repoRoot, write } from './testkit.mjs';

const EXTRA_SLICE = `import { defineSlice } from './slice';

export const extraSlice = defineSlice({
  EXTRA_WITHOUT_LOCAL: { comment: 'A variable with no local value', parse: (raw: string) => raw },
  EXTRA_WITH_LOCAL: { comment: 'A variable with a local value', parse: (raw: string) => raw, local: 'abc' },
});
`;

/** The slice exports as the configuration package reads them: name, local value (or null). */
function declaredVariables() {
  const script = `
    import { createJiti } from 'jiti';
    const jiti = createJiti(process.cwd() + '/', { fsCache: false, moduleCache: false });
    const mod = await jiti.import(process.cwd() + '/packages/config/src/slices/database.ts');
    const out = [];
    for (const slice of Object.values(mod)) for (const [name, v] of Object.entries(slice)) out.push([name, v.local ?? null, v.comment]);
    console.log(JSON.stringify(out));
  `;
  const res = spawnSync('node', ['--input-type=module', '-e', script], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  if (res.status !== 0) throw new Error(res.stderr);
  return JSON.parse(res.stdout);
}

test('the committed .env.example is what the generator makes from the slices', () => {
  const res = gen('env-example.mjs', repoRoot, '--check');
  expect({ status: res.status, err: res.err }).toEqual({ status: 0, err: '' });
});

test('the file lists every declared variable with its comment and a value only where the slice has one', () => {
  const text = read(repoRoot, '.env.example');
  const lines = text.split('\n');
  expect(lines[0]).toMatch(/^# Copy this file to \.env/);
  const declared = declaredVariables();
  expect(declared.length).toBeGreaterThan(0);
  for (const [name, local, comment] of declared) {
    const at = lines.indexOf(`${name}=${local ?? ''}`);
    expect({ name, found: at > 0 }).toEqual({ name, found: true });
    expect(lines[at - 1]).toBe(`# ${comment}`);
  }
  const assigned = lines.filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l)).map((l) => l.split('=')[0]);
  expect(assigned.sort()).toEqual(declared.map(([name]) => name).sort());
  expect(lines).toContain('OPENAI_API_KEY=');
  expect(text.endsWith('\n') && !text.endsWith('\n\n')).toBe(true);
});

test('a variable added to a slice makes the check fail until the file is regenerated', () => {
  const dir = copyOfRepo();
  try {
    expect(gen('env-example.mjs', dir, '--check').status).toBe(0);
    write(dir, 'packages/config/src/slices/extra.ts', EXTRA_SLICE);
    const stale = gen('env-example.mjs', dir, '--check');
    expect(stale.status).not.toBe(0);
    expect(stale.err).toContain('.env.example');
    expect(gen('env-example.mjs', dir).status).toBe(0);
    expect(gen('env-example.mjs', dir, '--check').status).toBe(0);
    const text = read(dir, '.env.example');
    expect(text).toContain('# A variable with no local value\nEXTRA_WITHOUT_LOCAL=\n');
    expect(text).toContain('# A variable with a local value\nEXTRA_WITH_LOCAL=abc\n');
  } finally {
    cleanup(dir);
  }
});

test('a variable declared in two slices fails and names both files', () => {
  const dir = copyOfRepo();
  try {
    write(
      dir,
      'packages/config/src/slices/dup.ts',
      EXTRA_SLICE.replace('extraSlice', 'dupSlice').replace('EXTRA_WITHOUT_LOCAL', 'DB_HOST'),
    );
    const res = gen('env-example.mjs', dir);
    expect(res.status).not.toBe(0);
    expect(res.err).toContain('DB_HOST');
    expect(res.err).toContain('slices/database.ts');
    expect(res.err).toContain('slices/dup.ts');
  } finally {
    cleanup(dir);
  }
});

test('a hand edit of the file is found by the check', () => {
  const dir = copyOfRepo();
  try {
    write(dir, '.env.example', `${read(dir, '.env.example')}API_PORT=4000\n`);
    expect(gen('env-example.mjs', dir, '--check').status).not.toBe(0);
  } finally {
    cleanup(dir);
  }
});
