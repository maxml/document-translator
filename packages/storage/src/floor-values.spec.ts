import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createFileStore, effectiveFloor, newStorageKey } from './index';

// Hostile review of PR #40: effectiveFloor is now the exported choke point of the floor. A value that is not a
// non-negative safe integer (or a percent outside 0..100) must not silently turn the guard off.
describe('hostile: the floor choke point refuses settings that would disable it', () => {
  test.each([
    ['NaN bytes', { freeSpaceFloorBytes: Number.NaN }],
    ['NaN percent', { freeSpaceFloorPercent: Number.NaN }],
    ['negative bytes', { freeSpaceFloorBytes: -1 }],
    ['percent over 100', { freeSpaceFloorPercent: 1000 }],
    ['fractional bytes', { freeSpaceFloorBytes: 0.5 }],
    ['zero bytes (the configuration requires at least 1)', { freeSpaceFloorBytes: 0, freeSpaceFloorPercent: 0 }],
  ])('%s is refused, not computed', (_name, settings) => {
    expect(() => effectiveFloor(1_000_000, settings as never)).toThrow();
  });

  test('a store built with a NaN floor still refuses a put on a full volume', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-review-nan-'));
    let store;
    try {
      store = await createFileStore({
        root,
        freeSpaceFloorBytes: Number.NaN,
        freeSpaceFloorPercent: 0,
        volumeSpace: async () => ({ freeBytes: 0, totalBytes: 1_000_000 }),
      });
    } catch {
      return; // refusing at construction is also acceptable
    }
    await expect(store.put(newStorageKey(), Readable.from([Buffer.from('x')]), { declaredSize: 1 })).rejects.toMatchObject({
      code: 'storage_full',
    });
    fs.rmSync(root, { recursive: true, force: true });
  });
});
