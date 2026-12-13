import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describeError, knownErrorCodes } from './error-lookup';

describe('every code of every messages fragment has a status and a message', () => {
  const dir = resolve(__dirname, 'errors');
  const fragments = readdirSync(dir).filter((name) => name.endsWith('.messages.json'));

  // Codes a failed job can name but no HTTP response carries: the model gateway's, the worker runtime's and the
  // translation stage's. errorText in error-text.ts holds them; the HTTP lookup does not.
  const JOB_ONLY = ['provider.messages.json', 'runtime.messages.json', 'translation.messages.json'];

  test('every fragment file is either in the HTTP lookup or named as job-only', () => {
    expect(fragments.filter((name) => JOB_ONLY.includes(name)).sort()).toEqual([...JOB_ONLY].sort());
    const http = fragments.filter((name) => !JOB_ONLY.includes(name));
    const fromFiles = http.flatMap((name) => Object.keys(require(resolve(dir, name))));
    expect(knownErrorCodes().sort()).toEqual(fromFiles.sort());
  });

  test('no job-only code resolves through the HTTP lookup', () => {
    const jobOnly = JOB_ONLY.flatMap((name) => Object.keys(require(resolve(dir, name))));
    expect(jobOnly.length).toBeGreaterThan(0);
    for (const code of jobOnly) {
      if (!knownErrorCodes().includes(code)) expect(describeError(code)).toBeUndefined();
    }
  });

  test('each code resolves to a status of 400 or more and a message with a next step', () => {
    for (const code of knownErrorCodes()) {
      const described = describeError(code);
      expect(described).toBeDefined();
      expect(described!.status).toBeGreaterThanOrEqual(400);
      expect(described!.message.length).toBeGreaterThan(0);
      expect(described!.next_step.length).toBeGreaterThan(0);
    }
  });

  test('an unknown code resolves to nothing', () => {
    expect(describeError('no_such_code')).toBeUndefined();
    expect(describeError('constructor')).toBeUndefined();
  });
});
