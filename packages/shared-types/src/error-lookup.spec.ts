import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describeError, knownErrorCodes } from './error-lookup';

describe('every code of every messages fragment has a status and a message', () => {
  const dir = resolve(__dirname, 'errors');
  const fragments = readdirSync(dir).filter((name) => name.endsWith('.messages.json'));

  test('the lookup lists every fragment file of the errors directory', () => {
    const fromFiles = fragments.flatMap((name) => Object.keys(require(resolve(dir, name))));
    expect(knownErrorCodes().sort()).toEqual(fromFiles.sort());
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
