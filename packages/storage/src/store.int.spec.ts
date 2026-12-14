const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');
const { makeRoot, removeRoots, walkFiles, filesNamed, collect, fillBuffer, sha256, ControlledSource, roomyOptions, waitFor } = require('../testing');

const lib = () => require('./index');

async function newStore() {
  const root = await makeRoot();
  const store = await lib().createFileStore(roomyOptions(root));
  return { root, store };
}

async function watchWrites(root) {
  // The spies below replace functions of node:fs and node:fs/promises. They only reach the file store driver when
  // Jest loads @nestjs/storage (an ES module package) through its CommonJS transform. With --experimental-vm-modules
  // Jest loads it as a native ES module, whose named imports of node:fs/promises are fixed bindings that a spy cannot
  // replace, so every rename and sync would go unseen and these tests would fail for no product reason.
  if (process.execArgv.concat(process.env.NODE_OPTIONS ?? '').join(' ').includes('experimental-vm-modules')) {
    throw new Error('store.int.spec.ts spies on node:fs and must run without --experimental-vm-modules');
  }
  const events = [];
  let active = true;
  const install = (target, name, kind) => {
    const original = target[name];
    const spy = jest.spyOn(target, name);
    spy.mockImplementation(function (...args) {
      if (active) {
        if (kind === 'rename') {
          const from = typeof args[0] === 'string' ? args[0] : undefined;
          const to = typeof args[1] === 'string' ? args[1] : undefined;
          let fromSizeAtCall;
          try {
            if (from) fromSizeAtCall = fs.statSync(from).size;
          } catch {}
          events.push({ kind, from, to, fromSizeAtCall });
        } else {
          events.push({ kind });
        }
      }
      return original.apply(this, args);
    });
    return spy;
  };
  for (const name of ['rename', 'renameSync']) install(fs, name, 'rename');
  install(fsp, 'rename', 'rename');
  for (const name of ['fsync', 'fdatasync', 'fsyncSync', 'fdatasyncSync']) install(fs, name, 'sync');
  const probePath = path.join(root, `.watch-probe-${Date.now()}-${Math.random()}`);
  const probe = await fsp.open(probePath, 'w');
  const prototype = Object.getPrototypeOf(probe);
  for (const name of ['sync', 'datasync']) {
    if (typeof prototype[name] === 'function') install(prototype, name, 'sync');
  }
  await probe.close();
  await fsp.unlink(probePath);
  return { events, stop: () => { active = false; } };
}

afterEach(() => jest.restoreAllMocks());
afterAll(async () => { await removeRoots(); });

describe('the store writes to a temporary file, syncs it and renames it before it reports done, and refuses every key that was not constructed', () => {

  test('put then get returns the same bytes, stat the size, and put reports size and sha256', async () => {
    const { store } = await newStore();
    const data = fillBuffer(2621440, 7);
    const key = lib().newStorageKey();
    const result = await store.put(key, Readable.from([data]));
    expect(result).toEqual({ size: 2621440, sha256: sha256(data) });
    expect(await collect(await store.get(key))).toEqual(data);
    expect(await store.stat(key)).toEqual({ size: 2621440 });
  });

  test('an empty file can be stored', async () => {
    const { store } = await newStore();
    const key = lib().newStorageKey();
    await store.put(key, Readable.from([Buffer.alloc(0)]));
    expect(await store.stat(key)).toEqual({ size: 0 });
    expect(await collect(await store.get(key))).toEqual(Buffer.alloc(0));
  });

  test('delete removes the file and deleting a missing key resolves', async () => {
    const { root, store } = await newStore();
    const key = lib().newStorageKey();
    await store.put(key, Readable.from([Buffer.from('stored')]));
    await store.delete(key);
    expect(await store.stat(key)).toBeNull();
    await expect(store.get(key)).rejects.toMatchObject({ code: 'storage_not_found' });
    await expect(store.delete(key)).resolves.toBeUndefined();
    expect(await filesNamed(root, key.value)).toEqual([]);
  });

  test('get of a missing key rejects with storage_not_found and stat resolves null', async () => {
    const { store } = await newStore();
    const key = lib().newStorageKey();
    await expect(store.get(key)).rejects.toMatchObject({ code: 'storage_not_found' });
    expect(await store.stat(key)).toBeNull();
  });

  test('a put to an existing key replaces the whole file', async () => {
    const { store } = await newStore();
    const key = lib().newStorageKey();
    await store.put(key, Readable.from([fillBuffer(1000, 1)]));
    await store.put(key, Readable.from([fillBuffer(700, 2)]));
    expect(await collect(await store.get(key))).toEqual(fillBuffer(700, 2));
  });

  test('a stored file lives under the root and the temporary directory is inside the root on the same device', async () => {
    const { root, store } = await newStore();
    const rootReal = fs.realpathSync(root);
    expect(fs.realpathSync(store.root)).toBe(rootReal);
    expect(store.tempDir.startsWith(rootReal + path.sep)).toBe(true);
    expect(fs.statSync(store.tempDir).dev).toBe(fs.statSync(root).dev);
    const key = lib().newStorageKey();
    await store.put(key, Readable.from([Buffer.from('same volume')]));
    const matches = await filesNamed(root, key.value);
    expect(matches).toHaveLength(1);
  });

  test('the file name the caller chose is not part of any path', async () => {
    const { root, store } = await newStore();
    const key = lib().newStorageKey();
    const data = Buffer.from('metadata is not a path');
    await store.put(key, Readable.from([data]), { declaredSize: data.length, fileName: 'invoice.pdf', contentType: 'application/pdf', label: 'report' } as any);
    const paths = await walkFiles(root);
    expect(paths.some(file => file.includes('report') || file.includes('invoice'))).toBe(false);
  });

  test('a put syncs the temporary file and then renames it to the key', async () => {
    const { root, store } = await newStore();
    const key = lib().newStorageKey();
    const watch = await watchWrites(root);
    try {
      await store.put(key, Readable.from([fillBuffer(1048576, 3)]));
      const syncIndex = watch.events.findIndex(event => event.kind === 'sync');
      const renames = watch.events.filter(event => event.kind === 'rename' && event.to && path.basename(event.to) === key.value);
      const renameIndex = watch.events.findIndex(event => event.kind === 'rename' && event.to && path.basename(event.to) === key.value);
      expect(syncIndex).toBeGreaterThanOrEqual(0);
      expect(renames).toHaveLength(1);
      expect(renameIndex).toBeGreaterThan(syncIndex);
    } finally {
      watch.stop();
    }
  });

  test('the rename moves a complete file from the temporary directory on the same volume', async () => {
    const { root, store } = await newStore();
    const key = lib().newStorageKey();
    const watch = await watchWrites(root);
    try {
      await store.put(key, Readable.from([fillBuffer(1048576, 4)]));
      const rename = watch.events.find(event => event.kind === 'rename' && event.to && path.basename(event.to) === key.value);
      expect(rename).toBeDefined();
      const from = rename.from;
      const to = rename.to;
      const fromDir = fs.realpathSync(path.dirname(from));
      const tempDir = fs.realpathSync(store.tempDir);
      expect(fromDir === tempDir || fromDir.startsWith(tempDir + path.sep)).toBe(true);      expect(rename.fromSizeAtCall).toBe(1048576);
      expect(path.basename(to)).toBe(key.value);
      const toDir = fs.realpathSync(path.dirname(to));
      const rootReal = fs.realpathSync(root);
      expect(toDir === rootReal || toDir.startsWith(rootReal + path.sep)).toBe(true);
      expect(fs.statSync(path.dirname(to)).dev).toBe(fs.statSync(path.dirname(from)).dev);
    } finally {
      watch.stop();
    }
  });

  test('the put is not reported done before the rename', async () => {
    const { root, store } = await newStore();
    const key = lib().newStorageKey();
    const source = new ControlledSource();
    const watch = await watchWrites(root);
    let done = false;
    let renameCountAtDone = 0;
    const pending = store.put(key, source, { declaredSize: 1048576 }).then(result => {
      done = true;
      renameCountAtDone = watch.events.filter(event => event.kind === 'rename').length;
      return result;
    });
    await waitFor(() => source.pulls > 0);
    source.send(fillBuffer(524288, 5));
    await waitFor(async () => {
      const files = await walkFiles(store.tempDir);
      for (const file of files) {
        if ((await fsp.stat(path.join(store.tempDir, file))).size === 524288) return true;
      }
      return false;
    });
    expect(done).toBe(false);
    expect(watch.events.filter(event => event.kind === 'rename')).toHaveLength(0);
    source.send(fillBuffer(524288, 6));
    source.finish();
    await pending;
    expect(renameCountAtDone).toBe(1);
    expect(watch.events.filter(event => event.kind === 'rename')).toHaveLength(1);
    watch.stop();
  });

  test('no rename happens for a failed put', async () => {
    const { root, store } = await newStore();
    const key = lib().newStorageKey();
    const source = new ControlledSource();
    const error = new Error('source failed');
    const watch = await watchWrites(root);
    const pending = store.put(key, source);
    const rejected = expect(pending).rejects.toMatchObject({ code: 'storage_write_failed', cause: error });
    await waitFor(() => source.pulls > 0);
    source.fail(error);
    await rejected;
    expect(watch.events.filter(event => event.kind === 'rename' && event.to && path.basename(event.to) === key.value)).toHaveLength(0);
    watch.stop();
  });

  const badKeyCases = [
    { label: 'plain valid-looking string', create: () => 'a'.repeat(32) },
    { label: 'traversal string', create: () => '../escape' },
    { label: 'plain object', create: () => ({ value: 'a'.repeat(32) }) },
    { label: 'null', create: () => null },
    { label: 'undefined', create: () => undefined },
    { label: 'forged traversal instance', create: marker => {
      const key = Object.create(lib().StorageKey.prototype);
      Object.defineProperty(key, 'value', { value: `../../${marker}` });
      return key;
    } },
    { label: 'forged uppercase instance', create: () => {
      const key = Object.create(lib().StorageKey.prototype);
      Object.defineProperty(key, 'value', { value: 'A'.repeat(32) });
      return key;
    } },
  ];
  const methods = ['put', 'get', 'stat', 'delete'];
  const invalidCalls = methods.flatMap(method => badKeyCases.map(item => [method, item.label]));
  test.each(invalidCalls)('%s rejects a key that was not constructed: %s', async (method, label) => {
    const { root, store } = await newStore();
    const marker = `escape-${Date.now()}-${Math.random()}`;
    const badCase = badKeyCases.find(item => item.label === label);
    const badKey = badCase.create(marker);
    const source = new ControlledSource();
    const watch = await watchWrites(root);
    const before = await walkFiles(root);
    try {
      if (method === 'put') {
        await expect(store.put(badKey, source)).rejects.toMatchObject({ code: 'invalid_storage_key' });
        expect(source.pulls).toBe(0);
      } else if (method === 'get') {
        await expect(store.get(badKey)).rejects.toMatchObject({ code: 'invalid_storage_key' });
      } else if (method === 'stat') {
        await expect(store.stat(badKey)).rejects.toMatchObject({ code: 'invalid_storage_key' });
      } else {
        await expect(store.delete(badKey)).rejects.toMatchObject({ code: 'invalid_storage_key' });
      }
      expect(watch.events.filter(event => event.kind === 'rename')).toHaveLength(0);
      expect(fs.existsSync(path.join(path.dirname(root), marker))).toBe(false);
      expect(fs.existsSync(path.resolve(root, '../../', marker))).toBe(false);
      expect(await walkFiles(root)).toEqual(before);
    } finally {
      watch.stop();
    }
  });

  test('a real key still works after refused calls', async () => {
    const { store } = await newStore();
    await expect(store.stat('../escape')).rejects.toMatchObject({ code: 'invalid_storage_key' });
    const key = lib().newStorageKey();
    const data = fillBuffer(512, 8);
    await store.put(key, Readable.from([data]));
    expect(await collect(await store.get(key))).toEqual(data);
  });
});
