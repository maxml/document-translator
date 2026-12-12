import { Readable } from 'node:stream';
import { fillBuffer, makeRoot, removeRoots, roomyOptions, walkFiles } from '../testing';

const lib = () => require('./index');

const FLOOR = 1048576;

describe('a put without a declared size keeps checking the free-space floor while it writes', () => {
  afterAll(async () => {
    await removeRoots();
  });

  test('the volume fills while the bytes arrive: the put is refused with storage_full and nothing is left', async () => {
    const root = await makeRoot();
    let calls = 0;
    const store = await lib().createFileStore(
      roomyOptions(root, {
        freeSpaceFloorBytes: FLOOR,
        // The first call (before the first byte) has room; every later call finds the volume below the floor.
        volumeSpace: async () => {
          calls += 1;
          return { freeBytes: calls === 1 ? FLOOR * 10 : FLOOR - 1, totalBytes: 1e9 };
        },
      }),
    );
    const key = lib().newStorageKey();
    const chunks = Array.from({ length: 8 }, (_, index) => fillBuffer(1048576, index + 1));
    let error: any;
    try {
      await store.put(key, Readable.from(chunks));
    } catch (caught) {
      error = caught;
    }
    expect(error?.code).toBe('storage_full');
    expect(await store.stat(key)).toBeNull();
    expect(await walkFiles(store.tempDir)).toEqual([]);
  });
});
