import { ControlledSource, fillBuffer, filesNamed, makeRoot, removeRoots, roomyOptions, walkFiles } from '../testing';

const lib = () => require('./index');

const FLOOR = 1048576;

describe('review r1: a declared size that is not a non-negative integer cannot skip the free space check', () => {
  afterAll(async () => {
    await removeRoots();
  });

  test.each([['NaN', Number.NaN], ['negative', -1e12], ['fractional', 0.5]])(
    'declaredSize %s with free space just above the floor is refused before the source is read',
    async (_label: string, declaredSize: number) => {
      const root = await makeRoot();
      // 100 bytes above the floor: a 5000-byte put must not land.
      const store = await lib().createFileStore(
        roomyOptions(root, {
          freeSpaceFloorBytes: FLOOR,
          volumeSpace: async () => ({ freeBytes: FLOOR + 100, totalBytes: 1e9 }),
        }),
      );
      const key = lib().newStorageKey();
      const source = new ControlledSource();
      source.send(fillBuffer(5000, 7));
      source.finish();
      let error: any;
      try {
        await store.put(key, source, { declaredSize });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeDefined();
      expect(error).toBeInstanceOf(lib().StorageError);
      expect(source.pulls).toBe(0);
      expect(await store.stat(key)).toBeNull();
      expect(await filesNamed(root, key.value)).toEqual([]);
      expect(await walkFiles(store.tempDir)).toEqual([]);
    },
  );
});
