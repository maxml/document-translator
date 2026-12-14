import { ControlledSource, collect, fillBuffer, filesNamed, makeRoot, removeRoots, roomyOptions, sha256, walkFiles } from '../testing';
import { Readable } from 'node:stream';
const lib = () => require('./index');
const path = require('node:path');

describe('a put under the free space floor is refused with nothing written', () => {
  let root: string;
  const mk = async (extra: Record<string, unknown> = {}) =>
    lib().createFileStore({ ...roomyOptions(root), ...extra });

  beforeEach(async () => {
    root = await makeRoot();
  });
  afterAll(async () => {
    await removeRoots();
  });

  function countingSource(bytes: number): ControlledSource {
    const source = new ControlledSource();
    source.send(fillBuffer(bytes));
    source.finish();
    return source;
  }

  function space(freeBytes: number, totalBytes: number) {
    const calls: string[] = [];
    const read: any = async (dir: string) => {
      calls.push(dir);
      return { freeBytes, totalBytes };
    };
    read.calls = calls;
    return read;
  }

  async function expectRefused(
    promise: Promise<unknown>,
    source: ControlledSource,
    store: any,
    key: any,
    testRoot: string,
  ) {
    let error: any;
    try {
      await promise;
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeDefined();
    expect(error.code).toBe('storage_full');
    expect(error).toBeInstanceOf(lib().StorageError);
    expect(source.pulls).toBe(0);
    expect(await store.stat(key)).toBeNull();
    expect(await filesNamed(testRoot, key.value)).toEqual([]);
    expect(await walkFiles(store.tempDir)).toEqual([]);
    return error;
  }

  test('free space under the floor refuses a put with no declared size', async () => {
    const key = lib().newStorageKey();
    const source = countingSource(300);
    const volumeSpace = space(999, 5000);
    const store = await mk({ freeSpaceFloorBytes: 1000, freeSpaceFloorPercent: 0, volumeSpace });
    await expectRefused(store.put(key, source), source, store, key, root);
    expect(volumeSpace.calls.length).toBeGreaterThanOrEqual(1);
    expect(
      volumeSpace.calls.every(
        (dir: string) => dir === root || dir.startsWith(`${root}${path.sep}`),
      ),
    ).toBe(true);
  });

  test('free space equal to the floor is accepted', async () => {
    const key = lib().newStorageKey();
    const source = countingSource(300);
    const store = await mk({ freeSpaceFloorBytes: 1000, freeSpaceFloorPercent: 0, volumeSpace: space(1000, 5000) });
    const result = await store.put(key, source);
    expect(result.size).toBe(300);
    expect((await store.stat(key)).size).toBe(300);
  });

  test.each([[1500, 501, true], [1500, 500, false], [1000, 0, false]])(
    'declared size %i with %i free bytes has refusal result %s',
    async (freeBytes, declaredSize, shouldRefuse) => {
      const key = lib().newStorageKey();
      const source = countingSource(declaredSize);
      const store = await mk({ freeSpaceFloorBytes: 1000, freeSpaceFloorPercent: 0, volumeSpace: space(freeBytes, 5000) });
      const options = { declaredSize };
      if (shouldRefuse) {
        await expectRefused(store.put(key, source, options), source, store, key, root);
      } else {
        const result = await store.put(key, source, options);
        expect(result.size).toBe(declaredSize);
        expect((await store.stat(key)).size).toBe(declaredSize);
      }
    },
  );

  test.each([
    [5e9, 100e9, 1e9, 10, undefined, true],
    [11e9, 100e9, 1e9, 10, undefined, false],
    [1.5e9, 2e9, 1e9, 10, undefined, false],
    [0.9e9, 2e9, 1e9, 10, undefined, true],
    [10e9, 100e9, 1e9, 10, 1, true],
    [10e9 + 1, 100e9, 1e9, 10, 1, false],
    [1000, 1000, 1, 100, undefined, false],
    [999, 1000, 1, 100, undefined, true],
  ])(
    'free %i of total %i with byte floor %i and percent floor %i',
    async (freeBytes, totalBytes, floorBytes, percent, declaredSize, shouldRefuse) => {
      const key = lib().newStorageKey();
      const source = countingSource(1);
      const volumeSpace = space(freeBytes, totalBytes);
      const store = await mk({ freeSpaceFloorBytes: floorBytes, freeSpaceFloorPercent: percent, volumeSpace });
      const options = declaredSize === undefined ? undefined : { declaredSize };
      if (shouldRefuse) {
        await expectRefused(store.put(key, source, options), source, store, key, root);
      } else {
        const result = await store.put(key, source, options);
        expect(result.size).toBe(1);
        expect((await store.stat(key)).size).toBe(1);
      }
    },
  );

  test('a refused put names the catalogue message', async () => {
    const key = lib().newStorageKey();
    const source = countingSource(1);
    const store = await mk({ freeSpaceFloorBytes: 1000, freeSpaceFloorPercent: 0, volumeSpace: space(999, 5000) });
    const error = await expectRefused(store.put(key, source), source, store, key, root);
    const message = require('@document-translator/shared-types').storageErrorMessage('storage_full');
    expect(typeof message).toBe('string');
    expect(message.length).toBeGreaterThan(0);
    expect(error.message).toBe(message);
  });

  test('the volume is read before the source even when the declared size is absent and the stream is large', async () => {
    const key = lib().newStorageKey();
    const source = countingSource(4 * 1024 * 1024);
    const store = await mk({ freeSpaceFloorBytes: 1000, freeSpaceFloorPercent: 0, volumeSpace: space(999, 5000) });
    await expectRefused(store.put(key, source), source, store, key, root);
  });

  test('a refused put leaves an earlier file at the same key untouched', async () => {
    const key = lib().newStorageKey();
    const original = fillBuffer(100);
    const firstSource = new ControlledSource();
    firstSource.send(original);
    firstSource.finish();
    const readable: Readable = firstSource;
    const firstStore = await mk();
    await firstStore.put(key, readable);
    const source = countingSource(200);
    const volumeSpace = space(999, 5000);
    const secondStore = await mk({ freeSpaceFloorBytes: 1000, freeSpaceFloorPercent: 0, volumeSpace });
    let error: any;
    try {
      await secondStore.put(key, source);
    } catch (caught) {
      error = caught;
    }
    expect(error.code).toBe('storage_full');
    expect(error).toBeInstanceOf(lib().StorageError);
    expect(source.pulls).toBe(0);
    expect(sha256(await collect(await secondStore.get(key)))).toBe(sha256(original));
    expect((await secondStore.stat(key)).size).toBe(100);
    expect((await filesNamed(root, key.value)).length).toBe(1);
    expect(await walkFiles(secondStore.tempDir)).toEqual([]);
  });

  test('a refused put leaves the directory exactly as it was', async () => {
    const key = lib().newStorageKey();
    const volumeSpace = space(999, 5000);
    const store = await mk({ freeSpaceFloorBytes: 1000, freeSpaceFloorPercent: 0, volumeSpace });
    const before = await walkFiles(root);
    const source = countingSource(300);
    await expectRefused(store.put(key, source), source, store, key, root);
    const after = await walkFiles(root);
    expect(after).toEqual(before);
  });

  test('the default reading is the real volume', async () => {
    const key = lib().newStorageKey();
    const source = countingSource(1000);
    const strictStore = await mk({ freeSpaceFloorBytes: Number.MAX_SAFE_INTEGER, freeSpaceFloorPercent: 0, volumeSpace: undefined });
    await expectRefused(strictStore.put(key, source), source, strictStore, key, root);
    const acceptedKey = lib().newStorageKey();
    const bytes = fillBuffer(1000);
    const acceptedSource = countingSource(1000);
    const acceptedStore = await mk({ freeSpaceFloorBytes: 1, freeSpaceFloorPercent: 0, volumeSpace: undefined });
    const result = await acceptedStore.put(acceptedKey, acceptedSource);
    expect(result.sha256).toBe(sha256(bytes));
    expect((await acceptedStore.stat(acceptedKey)).size).toBe(1000);
  });

  test('the injected reading is awaited on every put', async () => {
    const firstKey = lib().newStorageKey();
    const firstSource = countingSource(500);
    const calls: string[] = [];
    let freeBytes = 10000;
    const store = await mk({
      freeSpaceFloorBytes: 9000,
      freeSpaceFloorPercent: 0,
      volumeSpace: async (dir: string) => {
        calls.push(dir);
        return { freeBytes, totalBytes: 100000 };
      },
    });
    await store.put(firstKey, firstSource);
    freeBytes = 9000;
    const secondKey = lib().newStorageKey();
    const secondSource = countingSource(1);
    await expectRefused(store.put(secondKey, secondSource, { declaredSize: 1 }), secondSource, store, secondKey, root);
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });

  test('a failing reading refuses the put and writes nothing', async () => {
    const key = lib().newStorageKey();
    const source = countingSource(10);
    const store = await mk({
      freeSpaceFloorBytes: 1,
      freeSpaceFloorPercent: 0,
      volumeSpace: async () => {
        throw new Error('boom');
      },
    });
    await expect(store.put(key, source)).rejects.toBeDefined();
    expect(source.pulls).toBe(0);
    expect(await store.stat(key)).toBeNull();
    expect(await filesNamed(root, key.value)).toEqual([]);
    expect(await walkFiles(store.tempDir)).toEqual([]);
  });

  test('concurrent refused puts all leave nothing', async () => {
    const store = await mk({ freeSpaceFloorBytes: 1000, freeSpaceFloorPercent: 0, volumeSpace: space(999, 5000) });
    const keys = Array.from({ length: 10 }, () => lib().newStorageKey());
    const sources = keys.map(() => countingSource(50));
    const outcomes = await Promise.all(
      sources.map((source, index) => store.put(keys[index], source).then(() => null, error => error)),
    );
    expect(outcomes.length).toBe(10);
    for (let index = 0; index < outcomes.length; index += 1) {
      expect(outcomes[index].code).toBe('storage_full');
      expect(outcomes[index]).toBeInstanceOf(lib().StorageError);
      expect(sources[index].pulls).toBe(0);
      expect(await store.stat(keys[index])).toBeNull();
    }
    expect(await filesNamed(root, keys[0].value)).toEqual([]);
    expect(await walkFiles(store.tempDir)).toEqual([]);
  });
});
