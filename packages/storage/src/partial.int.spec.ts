import {
  makeRoot,
  removeRoots,
  walkFiles,
  filesNamed,
  collect,
  fillBuffer,
  sha256,
  ControlledSource,
  roomyOptions,
  waitFor,
} from '../testing';

const fsp = require('node:fs/promises');
const path = require('node:path');

type CaughtError = Error & { code?: string; cause?: unknown };

const lib = () => require('./index');
const open = async () => {
  const root = await makeRoot();
  const store = await lib().createFileStore(roomyOptions(root));
  return { root, store };
};

afterAll(() => removeRoots());

const rejection = async (promise: Promise<unknown>): Promise<CaughtError> => {
  try {
    await promise;
  } catch (error) {
    return error as CaughtError;
  }
  throw new Error('Expected the promise to reject');
};

const expectTempEmpty = async (store: any) => {
  await waitFor(async () => (await walkFiles(store.tempDir)).length === 0, 2000);
  expect(await walkFiles(store.tempDir)).toEqual([]);
};

const expectNothing = async (root: string, store: any, key: any) => {
  expect(await store.stat(key)).toBeNull();
  const error = await rejection(store.get(key));
  expect(error.code).toBe('storage_not_found');
  expect(await filesNamed(root, key.value)).toEqual([]);
  await expectTempEmpty(store);
};

const putBuffer = (store: any, key: any, bytes: Buffer, declaredSize?: number) => {
  const source = new ControlledSource();
  const options = declaredSize === undefined ? undefined : { declaredSize };
  const pending = store.put(key, source, options);
  source.send(bytes);
  source.finish();
  return pending;
};

describe('an interrupted put leaves no file', () => {
  test('a source that errors after some bytes rejects with storage_write_failed, the source error as cause, and leaves nothing', async () => {
    const { root, store } = await open();
    const { StorageError, newStorageKey } = lib();
    const key = newStorageKey();
    const source = new ControlledSource();
    source.send(fillBuffer(300000));
    const pending = rejection(store.put(key, source));
    await waitFor(() => source.pulls >= 1);
    const failure = new Error('source broke');
    source.fail(failure);
    const error = await pending;
    expect(error).toBeInstanceOf(StorageError);
    expect(error.code).toBe('storage_write_failed');
    expect(error.cause).toBe(failure);
    await expectNothing(root, store, key);
  });

  test('a source destroyed without an error leaves nothing', async () => {
    const { root, store } = await open();
    const key = lib().newStorageKey();
    const source = new ControlledSource();
    source.send(fillBuffer(300000));
    const pending = rejection(store.put(key, source));
    await waitFor(() => source.pulls >= 1);
    source.destroy();
    expect((await pending).code).toBe('storage_write_failed');
    await expectNothing(root, store, key);
  });

  test.each([
    [1000, 999],
    [1000, 0],
    [1000, 1001],
    [1000, 5000],
    [0, 1],
  ])(
    'a source that ends short or long of its declared size is refused and leaves nothing (%i declared, %i sent)',
    async (declaredSize, sentSize) => {
      const { root, store } = await open();
      const key = lib().newStorageKey();
      const source = new ControlledSource();
      const pending = rejection(store.put(key, source, { declaredSize }));
      if (sentSize > 0) {
        source.send(fillBuffer(sentSize));
      }
      source.finish();
      expect((await pending).code).toBe('storage_write_failed');
      await expectNothing(root, store, key);
    },
  );

  test('a source that ends at its declared size succeeds', async () => {
    const { store } = await open();
    const key = lib().newStorageKey();
    const bytes = fillBuffer(1000, 9);
    const result = await putBuffer(store, key, bytes, 1000);
    expect(result).toEqual({ size: 1000, sha256: sha256(bytes) });
    expect(await collect(await store.get(key))).toEqual(bytes);
  });

  test('stat describes nothing while a put is half done and the file once it is whole', async () => {
    const { root, store } = await open();
    const key = lib().newStorageKey();
    const first = fillBuffer(300000, 1);
    const second = fillBuffer(300000, 2);
    const source = new ControlledSource();
    const pending = store.put(key, source, { declaredSize: 600000 });
    source.send(first);
    await waitFor(async () => {
      const files = await walkFiles(store.tempDir);
      if (files.length !== 1) {
        return false;
      }
      const info = await fsp.stat(path.join(store.tempDir, files[0]));
      return info.size >= 300000;
    }, 2000);
    expect(await store.stat(key)).toBeNull();
    expect((await rejection(store.get(key))).code).toBe('storage_not_found');
    expect(await filesNamed(root, key.value)).toEqual([]);
    source.send(second);
    source.finish();
    const result = await pending;
    const expected = Buffer.concat([first, second]);
    expect(result).toEqual({ size: 600000, sha256: sha256(expected) });
    expect(await store.stat(key)).toEqual({ size: 600000 });
    expect(await collect(await store.get(key))).toEqual(expected);
  });

  test('a failed put over an existing key keeps the old complete file', async () => {
    const { store } = await open();
    const key = lib().newStorageKey();
    const original = fillBuffer(2000, 1);
    await putBuffer(store, key, original);
    const source = new ControlledSource();
    const pending = rejection(store.put(key, source, { declaredSize: 2000 }));
    source.send(fillBuffer(500, 2));
    await waitFor(() => source.pulls >= 1);
    source.fail(new Error('replacement broke'));
    expect((await pending).code).toBe('storage_write_failed');
    expect(await store.stat(key)).toEqual({ size: 2000 });
    expect(await collect(await store.get(key))).toEqual(original);
    await expectTempEmpty(store);
  });

  test('ten failing puts together leave nothing', async () => {
    const { root, store } = await open();
    const entries = Array.from({ length: 10 }, (_, index) => {
      const key = lib().newStorageKey();
      const source = new ControlledSource();
      const pending = rejection(store.put(key, source, { declaredSize: 200000 }));
      source.send(fillBuffer(100000, index + 1));
      return { key, source, pending };
    });
    await Promise.all(entries.map(({ source }) => waitFor(() => source.pulls >= 1)));
    for (const { source } of entries) {
      source.fail(new Error('concurrent failure'));
    }
    const errors = await Promise.all(entries.map(({ pending }) => pending));
    for (const error of errors) {
      expect(error.code).toBe('storage_write_failed');
    }
    const names = new Set(entries.map(({ key }) => key.value));
    const files = await walkFiles(root);
    expect(files.filter((file) => names.has(path.basename(file)))).toEqual([]);
    await expectTempEmpty(store);
  });

  test('a failed put does not disturb a successful one running at the same time', async () => {
    const { root, store } = await open();
    const goodKey = lib().newStorageKey();
    const badKey = lib().newStorageKey();
    const first = fillBuffer(200000, 3);
    const second = fillBuffer(200000, 4);
    const goodSource = new ControlledSource();
    const goodPut = store.put(goodKey, goodSource, { declaredSize: 400000 });
    goodSource.send(first);
    const badSource = new ControlledSource();
    const badPut = rejection(store.put(badKey, badSource, { declaredSize: 200000 }));
    badSource.send(fillBuffer(100000, 5));
    await waitFor(() => goodSource.pulls >= 1 && badSource.pulls >= 1);
    badSource.fail(new Error('other put broke'));
    expect((await badPut).code).toBe('storage_write_failed');
    goodSource.send(second);
    goodSource.finish();
    const expected = Buffer.concat([first, second]);
    expect(await goodPut).toEqual({ size: 400000, sha256: sha256(expected) });
    expect(await collect(await store.get(goodKey))).toEqual(expected);
    await expectNothing(root, store, badKey);
  });

  test('a put from a source that errors before sending any byte leaves nothing', async () => {
    const { root, store } = await open();
    const key = lib().newStorageKey();
    const source = new ControlledSource();
    const pending = rejection(store.put(key, source, { declaredSize: 10 }));
    source.fail(new Error('failed before bytes'));
    expect((await pending).code).toBe('storage_write_failed');
    await expectNothing(root, store, key);
  });

  test('a successful put leaves nothing in the temporary directory', async () => {
    const { store } = await open();
    const key = lib().newStorageKey();
    const bytes = fillBuffer(700000, 6);
    expect(await putBuffer(store, key, bytes)).toEqual({
      size: 700000,
      sha256: sha256(bytes),
    });
    expect(await walkFiles(store.tempDir)).toEqual([]);
    expect(await collect(await store.get(key))).toEqual(bytes);
  });

  test('a failed put can be retried at the same key', async () => {
    const { root, store } = await open();
    const key = lib().newStorageKey();
    const source = new ControlledSource();
    const failed = rejection(store.put(key, source, { declaredSize: 1234 }));
    source.send(fillBuffer(100, 7));
    await waitFor(() => source.pulls >= 1);
    source.fail(new Error('first attempt broke'));
    expect((await failed).code).toBe('storage_write_failed');
    await expectNothing(root, store, key);
    const bytes = fillBuffer(1234, 8);
    expect(await putBuffer(store, key, bytes)).toEqual({
      size: 1234,
      sha256: sha256(bytes),
    });
    expect(await collect(await store.get(key))).toEqual(bytes);
  });
});
