import { ControlledSource, fillBuffer, makeRoot, removeRoots, roomyOptions, walkFiles, waitFor } from '../testing';

const fsp = require('node:fs/promises');
const path = require('node:path');

const lib = () => require('./index');

const DECLARED = 1024;
const EXTRA = 4 * 1048576;

async function largestTempFile(tempDir: string): Promise<number> {
  let largest = 0;
  for (const file of await walkFiles(tempDir)) {
    const size = (await fsp.stat(path.join(tempDir, file)).catch(() => ({ size: 0 }))).size;
    if (size > largest) largest = size;
  }
  return largest;
}

describe('review r1: a put stops as soon as its bytes exceed the declared size', () => {
  afterAll(async () => {
    await removeRoots();
  });

  test('a source that sends more than declaredSize and never ends is refused without writing past the declared size', async () => {
    const root = await makeRoot();
    // The free space covers the declared size and nothing more above the floor.
    const store = await lib().createFileStore(
      roomyOptions(root, {
        freeSpaceFloorBytes: 1048576,
        volumeSpace: async () => ({ freeBytes: 1048576 + DECLARED, totalBytes: 1e9 }),
      }),
    );
    const key = lib().newStorageKey();
    const source = new ControlledSource();
    let settled: { ok: boolean; error?: any } | undefined;
    const pending = store.put(key, source, { declaredSize: DECLARED }).then(
      () => {
        settled = { ok: true };
      },
      (error: unknown) => {
        settled = { ok: false, error };
      },
    );
    await waitFor(() => source.pulls > 0);
    source.send(fillBuffer(DECLARED, 1));
    source.send(fillBuffer(EXTRA, 2));
    let largest = 0;
    try {
      await waitFor(async () => {
        largest = Math.max(largest, await largestTempFile(store.tempDir));
        return settled !== undefined || largest > DECLARED;
      }, 5000);
    } catch {
      // Neither happened in time: the put is still waiting for the end of an over-long source.
    }
    largest = Math.max(largest, await largestTempFile(store.tempDir));
    const before = settled;
    source.destroy();
    await pending;
    expect(largest).toBeLessThanOrEqual(DECLARED);
    expect(before).toBeDefined();
    expect(before?.ok).toBe(false);
    expect(before?.error?.code).toBe('storage_write_failed');
    expect(await store.stat(key)).toBeNull();
  });
});
