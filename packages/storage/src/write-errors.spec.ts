// What the driver answers when the file system itself fails during a put, after the floor check passed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

let failure: Error = new Error('unset');
jest.mock('@nestjs/storage', () => {
  const actual = jest.requireActual('@nestjs/storage');
  class LocalDisk extends actual.LocalDisk {
    async put(_key: string, body: AsyncIterable<Buffer>): Promise<unknown> {
      for await (const _chunk of body) throw failure;
      return undefined;
    }
  }
  return { ...actual, LocalDisk };
});

import { createFileStore, newStorageKey } from './index';

async function putWith(error: Error): Promise<unknown> {
  failure = error;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dt-write-errors-'));
  try {
    const store = await createFileStore({
      root,
      freeSpaceFloorBytes: 1,
      freeSpaceFloorPercent: 0,
      volumeSpace: async () => ({ freeBytes: 10_000_000, totalBytes: 20_000_000 }),
    });
    return await store.put(newStorageKey(), Readable.from([Buffer.from('x')]), { declaredSize: 1 }).catch((e: unknown) => e);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
const errno = (code: string, cause?: unknown): Error => Object.assign(new Error(`${code}: boom`), { code }, cause === undefined ? {} : { cause });

describe('the driver maps an out-of-space errno of the file system to storage_full, and nothing else', () => {
  test.each([['ENOSPC'], ['EDQUOT']])('%s is storage_full and keeps the errno as its cause', async (code) => {
    expect(await putWith(errno(code))).toMatchObject({ code: 'storage_full', cause: { code } });
  });

  test('an ENOSPC wrapped as the cause of another error is found', async () => {
    expect(await putWith(Object.assign(new Error('write failed'), { cause: errno('ENOSPC') }))).toMatchObject({ code: 'storage_full' });
  });

  test.each([['EIO'], ['EACCES'], ['EROFS']])('%s stays storage_write_failed, so a worker still retries it', async (code) => {
    expect(await putWith(errno(code))).toMatchObject({ code: 'storage_write_failed' });
  });
});
