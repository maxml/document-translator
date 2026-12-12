import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rm, stat, statfs, readFile, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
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
  /** A temporary file not written for this long is stale and any store start may remove it. Default one hour. */
  staleTempMs?: number;
}

const STALE_TEMP_MS = 3600000;
const LEASE_MS = 60000;
const HEARTBEAT_MS = 10000;
const RUNNING_CHECK_BYTES = 1048576;

type Owner = { host: string; pid: number; start: string | null };

async function processStart(pid: number): Promise<string | null> {
  try {
    const text = await readFile(`/proc/${pid}/stat`, 'utf8');
    return text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)[19] ?? null;
  } catch {
    return null;
  }
}

const heartbeats = new Map<string, NodeJS.Timeout>();

// Every process that opens a store on a root records who it is (host, pid, start time) in
// `.nest-storage/owners` and refreshes the record while it lives, so another process can tell a live
// writer from a dead one.
async function registerOwner(root: string): Promise<void> {
  const self: Owner = { host: hostname(), pid: process.pid, start: await processStart(process.pid) };
  const dir = path.join(root, '.nest-storage', 'owners');
  const file = path.join(dir, `${createHash('sha256').update(self.host).digest('hex').slice(0, 12)}-${self.pid}.json`);
  await mkdir(dir, { recursive: true });
  await writeFile(file, JSON.stringify(self));
  if (heartbeats.has(root)) return;
  const timer = setInterval(() => {
    mkdir(dir, { recursive: true })
      .then(() => writeFile(file, JSON.stringify(self)))
      .catch(() => undefined);
  }, HEARTBEAT_MS);
  timer.unref();
  heartbeats.set(root, timer);
}

async function isLiveForeignOwner(file: string): Promise<boolean> {
  let owner: Owner;
  let modified: number;
  try {
    owner = JSON.parse(await readFile(file, 'utf8')) as Owner;
    modified = (await stat(file)).mtimeMs;
  } catch {
    return false;
  }
  if (owner.host === hostname() && owner.pid === process.pid) return false;
  if (owner.host === hostname() && owner.start !== null && typeof owner.pid === 'number') {
    return (await processStart(owner.pid)) === owner.start;
  }
  return Date.now() - modified < LEASE_MS;
}

// The sweep removes only a temporary file that is stale (not written for staleMs) or whose owner is gone:
// no other live process holds a store on this root, and no put of this process is in flight.
// It never removes the in-flight put of another live process.
let putsInFlight = 0;

async function sweepTempDir(root: string, tempDir: string, staleMs: number): Promise<void> {
  const ownersDir = path.join(root, '.nest-storage', 'owners');
  let foreignLive = false;
  for (const entry of await listDirectory(ownersDir)) {
    const file = path.join(ownersDir, entry.name);
    if (await isLiveForeignOwner(file)) foreignLive = true;
    else if (!file.endsWith(`-${process.pid}.json`)) await rm(file, { force: true });
  }
  const now = Date.now();
  for (const entry of await readdir(tempDir)) {
    const file = path.join(tempDir, entry);
    let modified: number;
    try {
      modified = (await lstat(file)).mtimeMs;
    } catch {
      continue;
    }
    const stale = now - modified > staleMs;
    if (stale || (!foreignLive && putsInFlight === 0)) await rm(file, { recursive: true, force: true });
  }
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
  await registerOwner(root);
  await sweepTempDir(root, tempDir, options.staleTempMs ?? STALE_TEMP_MS);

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
      const keyValue = assertStorageKey(key);
      // A declared size that is not a non-negative safe integer is refused before the volume or the source is touched.
      // The catalogue has no code for it (it is closed at four), so it is refused as storage_full: nothing is stored.
      const declaredSize = putOptions?.declaredSize;
      if (declaredSize !== undefined && !(Number.isSafeInteger(declaredSize) && declaredSize >= 0)) {
        throw new StorageError('storage_full');
      }
      let sourceError: Error | undefined;
      source.on('error', (error: Error) => {
        if (sourceError === undefined) sourceError = error;
      });

      const floorOf = (space: VolumeSpace): number =>
        Math.max(floorBytes, Math.ceil((space.totalBytes * floorPercent) / 100));
      const space = await readSpace(root);
      const floor = floorOf(space);
      if (space.freeBytes < floor || (declaredSize !== undefined && space.freeBytes - declaredSize < floor)) {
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
        let checkedAt = 0;
        for await (const chunk of source) {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          // Stop before this chunk lands when it would pass the declared size.
          if (declaredSize !== undefined && size + buffer.length > declaredSize) {
            throw new Error('The source is longer than the declared size');
          }
          // Without a declared size the free-space floor is checked again at every mebibyte.
          if (declaredSize === undefined && size + buffer.length - checkedAt >= RUNNING_CHECK_BYTES) {
            const now = await readSpace(root);
            if (now.freeBytes < floorOf(now)) throw new StorageError('storage_full');
            checkedAt = size + buffer.length;
          }
          size += buffer.length;
          hash.update(buffer);
          yield buffer;
        }
        if (declaredSize !== undefined && size !== declaredSize) {
          throw new Error('Declared size does not match the source size');
        }
      };

      putsInFlight += 1;
      try {
        await disk.put(keyValue, body());
      } catch (error) {
        if (error instanceof StorageError && error.code === 'storage_full') throw error;
        if (sourceTouched || sourceError !== undefined) {
          throw new StorageError('storage_write_failed', { cause: sourceError ?? error });
        }
        throw error;
      } finally {
        putsInFlight -= 1;
      }
      return { size, sha256: hash.digest('hex') };
    },
    get: async (key) => {
      const keyValue = assertStorageKey(key);
      try {
        const result = await disk.get(keyValue);
        return result.body;
      } catch (error) {
        if (isMissing(error)) throw new StorageError('storage_not_found');
        throw error;
      }
    },
    stat: async (key) => {
      const keyValue = assertStorageKey(key);
      try {
        const result = await disk.stat(keyValue);
        return { size: result.size };
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    delete: async (key) => {
      const keyValue = assertStorageKey(key);
      try {
        await disk.delete(keyValue);
      } catch (error) {
        if (isMissing(error)) return;
        throw error;
      }
    },
  };
}
