import { makeRequest } from '../test/memo-helpers';
import { startStubEngine, DEFAULT_DIGEST, DEFAULT_MODELS_CHECKSUM } from '../../engine/src/testing/stub-engine';
import { createEngineAdapter } from '../../engine/src/adapter';

function memo(): any {
  return require('./index');
}

const FIELDS = [
  'engineId', 'imageDigest', 'modelVersion', 'source',
  'target', 'format', 'glossary',
] as const;

describe('memo key', () => {
  it('crafted field splits with equal concatenation give different keys', () => {
    const { memoKey } = memo();
    const crafted = 'ab|c:d\\' + String.fromCharCode(0) + 'e1f2';
    const cuts: string[][] = [];

    function generate(start: number, pieces: string[]): void {
      if (pieces.length === FIELDS.length - 1) {
        if (start < crafted.length) {
          cuts.push([...pieces, crafted.slice(start)]);
        }
        return;
      }
      const needed = FIELDS.length - pieces.length - 1;
      for (let end = start + 1; end <= crafted.length - needed; end += 1) {
        generate(end, [...pieces, crafted.slice(start, end)]);
      }
    }

    function keyFor(pieces: string[]): string {
      const request: any = makeRequest({ text: 'same text' });
      FIELDS.forEach((field, index) => {
        request[field] = pieces[index];
      });
      return memoKey(request);
    }

    generate(0, []);

    expect(cuts).toHaveLength(462);
    for (const pieces of cuts) {
      expect(pieces).toHaveLength(FIELDS.length);
      expect(pieces.every((piece) => piece.length > 0)).toBe(true);
      expect(pieces.join('')).toBe(crafted);
    }
    const keys = cuts.map(keyFor);
    expect(new Set(keys).size).toBe(cuts.length);
    for (const key of keys) {
      expect(key).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(keyFor(cuts[0])).toBe(keys[0]);
  });

  it('changing any one key field is a miss', () => {
    const { memoKey, MEMO_KEY_SCHEMA_VERSION } = memo();
    const base = makeRequest();
    const baseKey = memoKey(base);
    const rows: Array<{ name: string; key: () => string }> = [
      ...FIELDS.map((field) => ({
        name: field,
        key: () =>
          memoKey({
            ...base,
            [field]: `${base[field]}-changed`,
          }),
      })),
      {
        name: 'schemaVersion',
        key: () => memoKey(base, MEMO_KEY_SCHEMA_VERSION + 1),
      },
    ];
    const keys = new Map<string, string>([['base', baseKey]]);

    expect(memoKey({ ...base })).toBe(baseKey);
    expect(memoKey(base, MEMO_KEY_SCHEMA_VERSION)).toBe(baseKey);
    expect(rows).toHaveLength(8);
    for (const row of rows) {
      const key = row.key();
      expect(key).not.toBe(baseKey);
      keys.set(row.name, key);
    }
    expect(keys.size).toBe(9);
    expect(new Set(keys.values()).size).toBe(keys.size);
  });

  it('the engine version string of the adapter moves the key', async () => {
    const { memoKey } = memo();
    const stub = await startStubEngine();
    try {
      async function version(modelsChecksum: string): Promise<string> {
        const adapter = createEngineAdapter({
          baseUrl: stub.url,
          imageDigest: DEFAULT_DIGEST,
          modelsChecksum,
          timeoutMs: 5000,
          retries: 0,
        });
        const result = await adapter.translate(
          {
            text: 'hello world',
            format: 'text',
            source: 'en',
            target: 'uk',
            requestId: 'r1',
          },
          AbortSignal.timeout(10000),
        );
        if ('status' in result) {
          throw new Error(
            `stub engine refused the translation: ${JSON.stringify(result)}`,
          );
        }
        return result.engineVersion;
      }

      const baseRequest = makeRequest();
      const keyFor = (modelVersion: string): string =>
        memoKey({ ...baseRequest, modelVersion });
      const initialKey = keyFor(await version(DEFAULT_MODELS_CHECKSUM));

      expect(keyFor(await version(DEFAULT_MODELS_CHECKSUM))).toBe(initialKey);
      expect(keyFor(await version('1'.repeat(64)))).not.toBe(initialKey);

      stub.setSpecVersion('1.11.0');
      const specKey = keyFor(await version(DEFAULT_MODELS_CHECKSUM));
      expect(specKey).not.toBe(initialKey);

      stub.setLanguages([
        { code: 'en', name: 'English', targets: ['uk'] },
        { code: 'uk', name: 'Ukrainian', targets: ['en'] },
      ]);
      const languagesKey = keyFor(await version(DEFAULT_MODELS_CHECKSUM));
      expect(languagesKey).not.toBe(specKey);
    } finally {
      await stub.close();
    }
  }, 20000);

  it('the text enters the key as its core text', () => {
    const { memoKey } = memo();
    const keyFor = (text: string): string =>
      memoKey(makeRequest({ text }));
    const hello = keyFor('Hello world');

    expect(keyFor(' Hello world')).toBe(hello);
    expect(keyFor('Hello world \n')).toBe(hello);
    expect(keyFor('\t Hello world\r\n')).toBe(hello);

    expect(keyFor('caf' + String.fromCodePoint(0xe9))).toBe(
      keyFor('caf' + String.fromCodePoint(0x65, 0x301)),
    );
    expect(keyFor('a\r\nb')).toBe(keyFor('a\nb'));
    expect(keyFor('a\rb')).toBe(keyFor('a\nb'));

    expect(keyFor('a  b')).not.toBe(keyFor('a b'));
    expect(keyFor('a b')).not.toBe(keyFor('a\tb'));
    expect(keyFor('Hello world')).not.toBe(keyFor('hello world'));
  });
});
