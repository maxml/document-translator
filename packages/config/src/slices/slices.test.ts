import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineSlice, readSlice } from './slice';
import { databaseSlice } from './database';

const ENV_EXAMPLE = join(__dirname, '../../../../.env.example');

function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (m) out[m[1]!] = m[2]!;
  }
  return out;
}

describe('the slice shape', () => {
  const slice = defineSlice({
    WIDTH: { comment: 'Width in pixels.', parse: (raw) => Number(raw), local: '10' },
    TOKEN: { comment: 'A token with no local value.', parse: (raw) => raw },
  });

  it('keeps the name, the comment and the optional local value of each variable', () => {
    expect(slice.WIDTH.comment).toBe('Width in pixels.');
    expect(slice.WIDTH.local).toBe('10');
    expect(slice.TOKEN.local).toBeUndefined();
  });

  it('reads a value from the environment through its parser', () => {
    expect(readSlice(slice, { WIDTH: '42', TOKEN: 'x' })).toEqual({ WIDTH: 42, TOKEN: 'x' });
  });

  it('falls back to the local value when the variable is missing or empty', () => {
    expect(readSlice(slice, { TOKEN: 'x' }).WIDTH).toBe(10);
    expect(readSlice(slice, { WIDTH: '', TOKEN: 'x' }).WIDTH).toBe(10);
  });

  it('throws an error that names the variable when there is no value and no local value', () => {
    expect(() => readSlice(slice, { WIDTH: '1' })).toThrow(/TOKEN/);
  });

  it('refuses a variable with an empty comment', () => {
    expect(() => defineSlice({ A: { comment: '  ', parse: (raw) => raw } })).toThrow(/A/);
  });
});

describe('the database slice', () => {
  it('declares the database credentials, the roles and the empty provider key', () => {
    expect(Object.keys(databaseSlice).sort()).toEqual(
      [
        'APP_DB_PASSWORD',
        'APP_DB_USER',
        'DB_HOST',
        'DB_PORT',
        'MIGRATOR_DB_PASSWORD',
        'MIGRATOR_DB_USER',
        'OPENAI_API_KEY',
        'POSTGRES_DB',
        'POSTGRES_PASSWORD',
        'POSTGRES_USER',
      ].sort(),
    );
    expect(databaseSlice.OPENAI_API_KEY.local).toBe('');
  });

  it('gives every variable a comment', () => {
    for (const [name, variable] of Object.entries(databaseSlice)) {
      expect(variable.comment.trim().length).toBeGreaterThan(10);
      expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
  });

  it('agrees with .env.example on every local value (the file is what a clone starts from)', () => {
    const file = parseEnvFile(readFileSync(ENV_EXAMPLE, 'utf8'));
    for (const [name, variable] of Object.entries(databaseSlice)) {
      expect({ name, value: file[name] }).toEqual({ name, value: variable.local });
    }
  });

  it('reads with no environment at all: the local values make a working set', () => {
    const values = readSlice(databaseSlice, {});
    expect(values.DB_PORT).toBe(5432);
    expect(values.OPENAI_API_KEY).toBe('');
  });
});
