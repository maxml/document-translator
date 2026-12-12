import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { databaseSlice } from './database';
import { deadlinesSlice } from './deadlines';
import { engineSlice } from './engine';
import { portsSlice } from './ports';
import { readSlice } from './slice';

const URL_KEY = 'TRANSLATE_ENGINE_URL';
const variables = engineSlice as unknown as Record<string, { local: string; comment: unknown }>;
const read = (env: Record<string, string>): Record<string, unknown> =>
  readSlice(engineSlice, env) as unknown as Record<string, unknown>;

describe('the engine slice declares the engine address and no duration', () => {
  it('reads the local value when the environment is empty', () => {
    const local = variables[URL_KEY]!.local;
    expect(read({})[URL_KEY]).toBe(local);
    expect(local.startsWith('http://')).toBe(true);
    expect(() => new URL(local)).not.toThrow();
  });

  it('lets an environment value win and ignores an empty one', () => {
    const value = 'http://engine.internal:5000';
    expect(read({ [URL_KEY]: value })[URL_KEY]).toBe(value);
    expect(read({ [URL_KEY]: '' })[URL_KEY]).toBe(variables[URL_KEY]!.local);
  });

  it.each(['engine', 'ftp://engine:5000', 'javascript:alert(1)', ' '])(
    'rejects %j as an engine address',
    (value) => {
      expect(() => read({ [URL_KEY]: value })).toThrow();
    },
  );

  it('declares no duration, count or backoff and no key owned by another slice', () => {
    const keys = Object.keys(engineSlice);
    const durationLike = /TIMEOUT|RETRIES|RETRY|BACKOFF|DEADLINE|_S$|_MS$/;
    for (const key of keys) {
      expect(key === URL_KEY || !durationLike.test(key)).toBe(true);
    }
    for (const other of [deadlinesSlice, databaseSlice, portsSlice]) {
      const otherKeys = new Set(Object.keys(other));
      expect(keys.filter((key) => otherKeys.has(key))).toEqual([]);
    }
  });

  it('names the variable when an engine identity value is malformed', () => {
    const cases: Array<[string, string]> = [
      ['TRANSLATE_ENGINE_IMAGE_DIGEST', 'unknown'],
      ['TRANSLATE_ENGINE_IMAGE_DIGEST', 'sha256:ABC'],
      ['TRANSLATE_ENGINE_MODELS_CHECKSUM', 'unknown'],
      ['TRANSLATE_ENGINE_MODELS_CHECKSUM', 'A'.repeat(64)],
      ['TRANSLATE_ENGINE_URL', 'ftp://engine'],
    ];
    for (const [name, value] of cases) {
      expect(() => read({ [name]: value })).toThrow(name);
    }
  });

  it('keeps the local identity equal to the pinned image digest and the sealed models list', () => {
    const root = join(__dirname, '..', '..', '..', '..');
    const compose = readFileSync(join(root, 'compose', 'translate-engine.yml'), 'utf8');
    const pinned = /@(sha256:[0-9a-f]{64})/.exec(compose)?.[1];
    expect(pinned).toBeDefined();
    const lock = readFileSync(join(root, 'services', 'translate-engine', 'models.lock'));
    const identity = read({});
    expect(identity['TRANSLATE_ENGINE_IMAGE_DIGEST']).toBe(pinned);
    expect(identity['TRANSLATE_ENGINE_MODELS_CHECKSUM']).toBe(createHash('sha256').update(lock).digest('hex'));
  });

  it('documents every variable with a non-empty comment', () => {
    for (const variable of Object.values(variables)) {
      expect(typeof variable.comment).toBe('string');
      expect((variable.comment as string).trim().length).toBeGreaterThan(0);
    }
  });
});
