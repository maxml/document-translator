import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, rm, stat, statfs, readFile, utimes } from 'node:fs/promises';
import { hostname } from 'node:os';
import * as path from 'node:path';
import type { Readable } from 'node:stream';
import { LocalDisk } from '@nestjs/storage';
import { StorageError } from './errors';
import { assertFloorSettings, effectiveFloor } from './floor';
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
  /** Required, with no default: a store without the configured floor must not be constructible (see floor.ts). */
  freeSpaceFloorBytes: number;
  freeSpaceFloorPercent: number;
  volumeSpace?: (dir: string) => Promise<VolumeSpace>;
  /** A temporary file not written for this long is stale and any store start may remove it. Default one hour. */
  staleTempMs?: number;
}

const STALE_TEMP_MS = 3600000;
const LEASE_MS = 60000;
const HEARTBEAT_MS = 10000;
const RUNNING_CHECK_BYTES = 1048576;

const OWNER_NAME = /^([0-9a-f]{12})-(\d+)-(\w+)$/;

async function processStart(pid: number): Promise<string | null> {
  try {
    const text = await readFile(`/proc/${pid}/stat`, 'utf8');
    return text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)[19] ?? null;
  } catch {
    return null;
  }
}

const heartbeats = new Map<string, NodeJS.Timeout>();

const HOST = createHash('sha256').update(hostname()).digest('hex').slice(0, 12);
let selfName: string | undefined;

// Every process that opens a store on a root records who it is as an empty directory named
// `<host hash>-<pid>-<start time>` in `.nest-storage/owners` (a directory, so the volume holds no extra file)
// and refreshes its modification time while it lives, so another process can tell a live writer from a dead one.
async function registerOwner(root: string): Promise<void> {
  selfName ??= `${HOST}-${process.pid}-${(await processStart(process.pid)) ?? 'na'}`;
  const dir = path.join(root, '.nest-storage', 'owners', selfName);
  await mkdir(dir, { recursive: true });
  if (heartbeats.has(root)) return;
  const timer = setInterval(() => {
    const now = new Date();
    mkdir(dir, { recursive: true })
      .then(() => utimes(dir, now, now))
      .catch(() => undefined);
  }, HEARTBEAT_MS);
  timer.unref();
  heartbeats.set(root, timer);
}

async function isLiveForeignOwner(ownersDir: string, name: string): Promise<boolean> {
  const parsed = OWNER_NAME.exec(name);
  if (parsed === null || name === selfName) return false;
  const [, host, pid, start] = parsed;
  if (host === HOST && start !== 'na') return (await processStart(Number(pid))) === start;
  try {
    return Date.now() - (await stat(path.join(ownersDir, name))).mtimeMs < LEASE_MS;
  } catch {
    return false;
  }
}

// The sweep removes only a temporary file that is stale (not written for staleMs) or whose owner is gone:
// no other live process holds a store on this root, and no put of this process is in flight.
// It never removes the in-flight put of another live process.
let putsInFlight = 0;

async function sweepTempDir(root: string, tempDir: string, staleMs: number): Promise<void> {
  const ownersDir = path.join(root, '.nest-storage', 'owners');
  let foreignLive = false;
  for (const entry of await listDirectory(ownersDir)) {
    if (await isLiveForeignOwner(ownersDir, entry.name)) foreignLive = true;
    else if (entry.name !== selfName) await rm(path.join(ownersDir, entry.name), { recursive: true, force: true });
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

/** An out-of-space errno of the file system, on the error or on its cause chain: ENOSPC (full) or EDQUOT (quota). */
function isNoSpace(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current !== null && typeof current === 'object'; depth++) {
    const code = (current as { code?: unknown }).code;
    if (code === 'ENOSPC' || code === 'EDQUOT') return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function createFileStore(options: FileStoreOptions): Promise<FileStore> {
  // Before anything touches the disk: a store without a valid floor is refused, not given a default.
  assertFloorSettings(options);
  await mkdir(options.root, { recursive: true });
  const root = await realpath(options.root);
  const tempDir = path.join(root, '.nest-storage', 'tmp');
  const disk = new LocalDisk({ root });
  await mkdir(tempDir, { recursive: true });
  await registerOwner(root);
  await sweepTempDir(root, tempDir, options.staleTempMs ?? STALE_TEMP_MS);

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

      const floorOf = (space: VolumeSpace): number => effectiveFloor(space.totalBytes, options);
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
        // The floor check passed and the file system itself is full (another writer, a volume quota): the same answer as
        // a refused put, so no caller has to read an errno. Other write errors (EIO, ...) stay storage_write_failed.
        if (error !== sourceError && isNoSpace(error)) throw new StorageError('storage_full', { cause: error });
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
