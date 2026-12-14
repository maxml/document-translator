'use strict';
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const fsp = require('node:fs/promises');
function loadStorage() {
  return require('/app');
}
function usage() {
  console.error('Usage: harness.cjs put <root> <bytes> | read <root> <key> | delete <root> <key> | tmpfs-full');
}
function parseBytes(value) {
  const bytes = Number(value);
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw new Error('invalid byte count');
  }
  return bytes;
}
function* chunks(total) {
  let remaining = total;
  let state = 5;
  while (remaining > 0) {
    const size = Math.min(1048576, remaining);
    const chunk = Buffer.allocUnsafe(size);
    for (let index = 0; index < size; index += 1) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      chunk[index] = state & 255;
    }
    yield chunk;
    remaining -= size;
  }
}
async function countFiles(directory) {
  let count = 0;
  const entries = await fsp.readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const child = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      count += await countFiles(child);
    } else if (entry.isFile()) {
      count += 1;
    }
  }
  return count;
}
async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === 'put') {
    if (args.length !== 2) {
      usage();
      throw new Error('invalid arguments');
    }
    const storage = loadStorage();
    const root = args[0];
    const bytes = parseBytes(args[1]);
    const key = storage.newStorageKey();
    const result = await storage.createFileStore({ root, freeSpaceFloorBytes: 0, freeSpaceFloorPercent: 0 })
      .then((store) => store.put(key, Readable.from(chunks(bytes)), { declaredSize: bytes }));
    console.log(`key=${key.value} sha256=${result.sha256}`);
    return;
  }
  if (command === 'read') {
    if (args.length !== 2) {
      usage();
      throw new Error('invalid arguments');
    }
    const storage = loadStorage();
    const hash = crypto.createHash('sha256');
    for await (const chunk of await storage.createFileStore({ root: args[0], freeSpaceFloorBytes: 0, freeSpaceFloorPercent: 0 }).then((store) => store.get(new storage.StorageKey(args[1])))) {
      hash.update(chunk);
    }
    console.log(`sha256=${hash.digest('hex')}`);
    return;
  }
  if (command === 'delete') {
    if (args.length !== 2) {
      usage();
      throw new Error('invalid arguments');
    }
    const storage = loadStorage();
    await storage.createFileStore({ root: args[0], freeSpaceFloorBytes: 0, freeSpaceFloorPercent: 0 }).then((store) => store.delete(new storage.StorageKey(args[1])));
    return;
  }
  if (command === 'tmpfs-full') {
    const storage = loadStorage();
    const store = await storage.createFileStore({
      root: '/data/tmpfs/store',
      freeSpaceFloorBytes: 4194304,
      freeSpaceFloorPercent: 0
    });
    let pulled = 0;
    const source = Readable.from((function* () {
      for (const chunk of chunks(6291456)) {
        pulled += chunk.length;
        yield chunk;
      }
    })());
    try {
      await store.put(storage.newStorageKey(), source, { declaredSize: 6291456 });
      throw new Error('tmpfs put was not refused');
    } catch (error) {
      if (!(error instanceof storage.StorageError)) {
        throw error;
      }
      const files = await countFiles('/data/tmpfs');
      console.log(`refused=${error.code} files=${files}`);
      return;
    }
  }
  usage();
  throw new Error('unknown command');
}
main().catch((error) => {
  const code = error && error.code ? error.code : String(error);
  process.stderr.write(`${code}\n`);
  process.exitCode = 1;
});
