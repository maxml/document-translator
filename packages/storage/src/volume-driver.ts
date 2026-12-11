import { createHash } from 'node:crypto';
import { mkdir, readdir, realpath, rm, stat, statfs, readFile } from 'node:fs/promises';
import * as path from 'node:path';
import type { Readable } from 'node:stream';
import { LocalDisk } from '@nestjs/storage';
import { StorageError } from './errors';
import { assertStorageKey } from './key';
import type { StorageKey } from './key';

export interface VolumeSpace {
  freeBytes: number;
  totalBytes: number;
}

export interface FileStore {
  readonly root: string;
  readonly tempDir: string;
  put(key: StorageKey, source: Readable, options?: { declaredSize?: number }): Promise<{ size: number; sha256: string }>;
  get(key: StorageKey): Promise<Readable>;
  stat(key: StorageKey): Promise<{ size: number } | null>;
  delete(key: StorageKey): Promise<void>;
}

export interface FileStoreOptions {
  root: string;
  freeSpaceFloorBytes?: number;
  freeSpaceFloorPercent?: number;
  volumeSpace?: (dir: string) => Promise<VolumeSpace>;
}

function isMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { code?: unknown; name?: unknown };
  return candidate.code === 'ENOENT' || candidate.name === 'StorageFileNotFoundError';
}

export async function listDirectory(dir: string): Promise<Array<{ name: string; isDirectory: boolean }>> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    return entries.map((entry) => ({ name: entry.name, isDirectory: entry.isDirectory() }));
  } catch (error) {
    if (isMissing(error)) return [];
    throw error;
  }
}

export async function readTextFile(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

export async function createFileStore(options: FileStoreOptions): Promise<FileStore> {
  await mkdir(options.root, { recursive: true });
  const root = await realpath(options.root);
  const tempDir = path.join(root, '.nest-storage', 'tmp');
  const disk = new LocalDisk({ root });
  await mkdir(tempDir, { recursive: true });
  for (const entry of await readdir(tempDir)) {
    await rm(path.join(tempDir, entry), { recursive: true, force: true });
  }

  const floorBytes = options.freeSpaceFloorBytes ?? 1073741824;
  const floorPercent = options.freeSpaceFloorPercent ?? 10;
  const readSpace = options.volumeSpace ?? (async (dir: string): Promise<VolumeSpace> => {
    const space = await statfs(dir);
    return {
      freeBytes: Number(space.bavail) * Number(space.bsize),
      totalBytes: Number(space.blocks) * Number(space.bsize),
    };
  });

  return {
    root,
    tempDir,
    put: async (key, source, putOptions) => {
      assertStorageKey(key);
      let sourceError: Error | undefined;
      source.on('error', (error: Error) => {
        if (sourceError === undefined) sourceError = error;
      });

      const space = await readSpace(root);
      const floor = Math.max(floorBytes, Math.ceil((space.totalBytes * floorPercent) / 100));
      const declaredSize = putOptions?.declaredSize;
      if (space.freeBytes < floor || (typeof declaredSize === 'number' && space.freeBytes - declaredSize < floor)) {
        throw new StorageError('storage_full');
      }
      if (sourceError !== undefined || source.destroyed || source.errored !== null) {
        const cause = sourceError ?? source.errored ?? undefined;
        throw new StorageError('storage_write_failed', { cause });
      }

      let size = 0;
      let sourceTouched = false;
      const hash = createHash('sha256');
      const body = async function* (): AsyncGenerator<Buffer> {
        sourceTouched = true;
        for await (const chunk of source) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          size += buffer.length;
          hash.update(buffer);
          yield buffer;
        }
        if (typeof declaredSize === 'number' && size !== declaredSize) {
          throw new Error('Declared size does not match the source size');
        }
      };

      try {
        await disk.put(key.value, body());
      } catch (error) {
        if (sourceTouched || sourceError !== undefined) {
          throw new StorageError('storage_write_failed', { cause: sourceError ?? error });
        }
        if (error instanceof StorageError) throw error;
        throw error;
      }
      return { size, sha256: hash.digest('hex') };
    },
    get: async (key) => {
      assertStorageKey(key);
      try {
        const result = await disk.get(key.value);
        return result.body;
      } catch (error) {
        if (isMissing(error)) throw new StorageError('storage_not_found');
        throw error;
      }
    },
    stat: async (key) => {
      assertStorageKey(key);
      try {
        const result = await disk.stat(key.value);
        return { size: result.size };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    delete: async (key) => {
      assertStorageKey(key);
      try {
        await disk.delete(key.value);
      } catch (error) {
        if (isMissing(error)) return;
        throw error;
      }
    },
  };
}
