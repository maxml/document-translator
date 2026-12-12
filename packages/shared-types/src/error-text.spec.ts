import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { allErrorTextCodes, errorText } from './error-text';

describe('errorText', () => {
  const dir = resolve(__dirname, 'errors');
  const files = readdirSync(dir).filter((name) => name.endsWith('.messages.json'));

  test('holds every code of every messages fragment file', () => {
    const fromFiles = files.flatMap((name) => Object.keys(require(resolve(dir, name))));
    expect(allErrorTextCodes().sort()).toEqual(fromFiles.sort());
  });

  test('every code has its own message and next step', () => {
    const messages = new Set<string>();
    for (const code of allErrorTextCodes()) {
      const text = errorText(code);
      expect(text?.message.length ?? 0).toBeGreaterThan(0);
      expect(text?.next_step.length ?? 0).toBeGreaterThan(0);
      messages.add(`${text?.message}|${text?.next_step}`);
    }
    expect(messages.size).toBe(allErrorTextCodes().length);
  });

  test('codes a job can fail with, which the HTTP lookup does not hold, resolve', () => {
    for (const code of ['empty_document', 'translation_output_failed', 'unit_dead', 'job_deadline_exceeded', 'provider_quota']) {
      expect(errorText(code)).toBeDefined();
    }
  });

  test('an unknown code and an object property name resolve to nothing', () => {
    expect(errorText('no_such_code')).toBeUndefined();
    expect(errorText('constructor')).toBeUndefined();
    expect(errorText('__proto__')).toBeUndefined();
  });
});
