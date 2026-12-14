// Hostile review round 2 of PR #40: the floor check passes (another writer fills the disk between the check and the
// write, or the floor is small), then the file system itself answers ENOSPC. Which code does the driver give?
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

jest.mock('@nestjs/storage', () => {
  const actual = jest.requireActual('@nestjs/storage');
  class LocalDisk extends actual.LocalDisk {
    async put(_key: string, body: AsyncIterable<Buffer>): Promise<unknown> {
      for await (const _chunk of body) {
        throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', errno: -28 });
      }
      return undefined;
    }
  }
  return { ...actual, LocalDisk };
});

import { createFileStore, newStorageKey } from './index';

test('an ENOSPC from the file system during a put is reported as storage_full (the volume is full), not as a failed write', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-r2-enospc-'));
  try {
    const store = await createFileStore({
      root,
      freeSpaceFloorBytes: 1,
      freeSpaceFloorPercent: 0,
      volumeSpace: async () => ({ freeBytes: 10_000_000, totalBytes: 20_000_000 }),
    });
    await expect(store.put(newStorageKey(), Readable.from([Buffer.from('x')]), { declaredSize: 1 })).rejects.toMatchObject({ code: 'storage_full' });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
