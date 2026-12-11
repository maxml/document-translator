// R1-5: the engine version changes when the baked models change (models.lock), not only
// when the base image digest, the engine software version or the language set changes.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createEngineAdapter, modelsLockChecksum } from './index';
import { DEFAULT_DIGEST, startStubEngine } from './testing/stub-engine';
import type { StubEngine } from './testing/stub-engine';

const ENGINE_DIR = join(__dirname, '..', '..', '..', 'services', 'translate-engine');
const LOCK = readFileSync(join(ENGINE_DIR, 'models.lock'), 'utf8');
const SEAL = /^ARG MODELS_LOCK_SHA256=([0-9a-f]{64})$/m.exec(
  readFileSync(join(ENGINE_DIR, 'Dockerfile'), 'utf8'),
)?.[1];

describe('R1-5 the engine version carries the checksum of the pinned models', () => {
  let stub: StubEngine;
  beforeEach(async () => {
    stub = await startStubEngine();
  });
  afterEach(async () => stub.close());

  const versionFor = async (modelsChecksum: string): Promise<string> => {
    const adapter = createEngineAdapter({
      baseUrl: stub.url,
      imageDigest: DEFAULT_DIGEST,
      timeoutMs: 1000,
      retries: 1,
      modelsChecksum,
    } as Parameters<typeof createEngineAdapter>[0]);
    const result = await adapter.translate(
      { text: 'Hello 2', format: 'text', source: 'en', target: 'uk', requestId: 'r' },
      new AbortController().signal,
    );
    if (!('engineVersion' in result)) throw new Error('translation expected');
    return result.engineVersion;
  };

  it('the same image, spec and languages with another models checksum give another version', async () => {
    const before = await versionFor('a'.repeat(64));
    const after = await versionFor('b'.repeat(64));
    expect(before).not.toBe(after);
    expect(before).toContain('a'.repeat(64));
    expect(after).toContain('b'.repeat(64));
  });

  it('changes when a model line of models.lock changes and not otherwise', () => {
    const upgraded = LOCK.replace('translate-en_uk-1_4', 'translate-en_uk-1_9');
    expect(upgraded).not.toBe(LOCK);
    expect(modelsLockChecksum(upgraded)).not.toBe(modelsLockChecksum(LOCK));
    expect(modelsLockChecksum(LOCK)).toBe(modelsLockChecksum(`${LOCK}`));
  });

  it('is the sha256 of the models.lock bytes, the value the Dockerfile seal holds', () => {
    expect(SEAL).toBeDefined();
    expect(modelsLockChecksum(LOCK)).toBe(createHash('sha256').update(LOCK).digest('hex'));
    expect(modelsLockChecksum(LOCK)).toBe(SEAL);
  });

  it.each([undefined, '', 'abc', 'g'.repeat(64), 'A'.repeat(64)])(
    'refuses the models checksum %j when one is given',
    (modelsChecksum) => {
      const make = () =>
        createEngineAdapter({
          baseUrl: 'http://127.0.0.1:1',
          imageDigest: DEFAULT_DIGEST,
          timeoutMs: 1000,
          retries: 1,
          modelsChecksum,
        } as Parameters<typeof createEngineAdapter>[0]);
      if (modelsChecksum === undefined) {
        expect(make).not.toThrow();
      } else {
        expect(make).toThrow();
      }
    },
  );
});
