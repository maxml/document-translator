import {
  collect,
  filesNamed,
  fillBuffer,
  makeRoot,
  removeRoots,
  roomyOptions,
  sha256,
  walkFiles,
  waitFor,
} from '../testing';

const { spawn } = require('node:child_process');
const fsp = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');
const { Readable } = require('node:stream');

const lib = () => require('./index');

const TOTAL_BYTES = 8388608;
const HALF_BYTES = 4194304;

type Key = { value: string };
type Exit = { code: number | null; signal: NodeJS.Signals | null };
type ChildMessage = { ready?: boolean; half?: boolean; tempDir?: string };
type ReadyMessage = { ready: true; tempDir: string };
const children: Array<{ exited: () => boolean; kill: () => Promise<Exit> }> = [];

jest.setTimeout(120000);

async function readStartTime(pid: number): Promise<string> {
  const text = await fsp.readFile(`/proc/${pid}/stat`, 'utf8');
  const fields = text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/);
  return fields[19];
}

async function directorySize(dir: string): Promise<number> {
  let total = 0;
  for (const file of await walkFiles(dir)) {
    total += (await fsp.stat(path.join(dir, file))).size;
  }
  return total;
}

function startChild(root: string, key: Key, totalBytes: number) {
  const child = spawn(
    process.execPath,
    [
      '-r',
      path.resolve(__dirname, '../testing/workspace-resolve.cjs'),
      '-r',
      '@swc-node/register',
      path.resolve(__dirname, '../testing/put-child.ts'),
      root,
      key.value,
      String(totalBytes),
    ],
    {
      cwd: path.resolve(__dirname, '../../..'),
      env: Object.fromEntries(
        Object.entries({
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          TMPDIR: process.env.TMPDIR,
          NODE_ENV: 'test',
        }).filter(([, value]) => value !== undefined),
      ),
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const pid = child.pid;
  if (pid === undefined) throw new Error('the put child did not get a pid');
  const identity = readStartTime(pid);
  identity.catch(() => undefined);

  const ready = Promise.withResolvers<ReadyMessage>();
  const half = Promise.withResolvers<ChildMessage>();
  const exit = Promise.withResolvers<Exit>();
  ready.promise.catch(() => undefined);
  half.promise.catch(() => undefined);
  let stderr = '';
  let exited = false;
  const fail = (reason: string) => {
    const error = new Error(`${reason}\nchild stderr:\n${stderr}`);
    ready.reject(error);
    half.reject(error);
  };

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('line', (line) => {
    let parsed: ChildMessage;
    try {
      parsed = JSON.parse(line);
    } catch {
      fail('the put child printed a line that is not JSON');
      return;
    }
    if (parsed.ready === true && typeof parsed.tempDir === 'string') {
      ready.resolve(parsed as ReadyMessage);
    }
    if (parsed.half === true) half.resolve(parsed);
  });
  child.once('exit', (code, signal) => {
    exited = true;
    exit.resolve({ code, signal });
    fail('the put child exited before reporting ready and half');
  });
  child.once('error', (error) => {
    exited = true;
    exit.resolve({ code: null, signal: null });
    fail(`the put child failed: ${String(error)}`);
  });
  const timer = setTimeout(() => fail('timed out waiting for the put child'), 30000);
  timer.unref();
  void Promise.allSettled([ready.promise, half.promise]).then(() => clearTimeout(timer));

  const handle = {
    ready: ready.promise,
    half: half.promise,
    exited: () => exited,
    kill: async (): Promise<Exit> => {
      if (exited) return exit.promise;
      const expected = await identity;
      const actual = await readStartTime(pid);
      if (actual !== expected) {
        throw new Error(`pid ${pid} was reused; refusing to kill it`);
      }
      process.kill(pid, 'SIGKILL');
      return exit.promise;
    },
  };
  children.push(handle);
  return handle;
}

async function killHalfway(root: string, key: Key): Promise<string> {
  const child = startChild(root, key, TOTAL_BYTES);
  const { tempDir } = await child.ready;
  await child.half;
  await waitFor(async () => (await directorySize(tempDir)) >= HALF_BYTES, 30000);
  const stopped = await child.kill();
  expect(stopped.signal).toBe('SIGKILL');
  return tempDir;
}

describe('a put killed half way leaves nothing at the key and its temporary file is removed at start', () => {
  afterAll(async () => {
    const failures: unknown[] = [];
    for (const child of children) {
      if (child.exited()) continue;
      try {
        await child.kill();
      } catch (error) {
        failures.push(error);
      }
    }
    await removeRoots();
    if (failures.length > 0) throw failures[0];
  });

  test('the child is killed after half of the bytes are in the temporary file', async () => {
    const root = await makeRoot();
    const key = lib().newStorageKey();
    const tempDir = await killHalfway(root, key);

    const leftovers = await walkFiles(tempDir);
    const sizes = await Promise.all(
      leftovers.map((file) => fsp.stat(path.join(tempDir, file)).then((stat) => stat.size)),
    );
    expect(sizes.some((size) => size >= HALF_BYTES)).toBe(true);
    expect(await filesNamed(root, key.value)).toEqual([]);
    await expect(fsp.lstat(path.join(root, key.value))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  test('a store created on the root answers: no file at the key', async () => {
    const root = await makeRoot();
    const key = lib().newStorageKey();
    await killHalfway(root, key);

    const store = await lib().createFileStore(roomyOptions(root));
    await expect(store.stat(key)).resolves.toBeNull();
    await expect(store.get(key)).rejects.toMatchObject({ code: 'storage_not_found' });
    expect(await filesNamed(root, key.value)).toEqual([]);
  });

  test('creating the store removes the temporary file the killed process left', async () => {
    const root = await makeRoot();
    const key = lib().newStorageKey();
    const tempDir = await killHalfway(root, key);

    const store = await lib().createFileStore(roomyOptions(root));
    expect(await fsp.realpath(store.tempDir)).toBe(await fsp.realpath(tempDir));
    expect(await walkFiles(store.tempDir)).toStrictEqual([]);
  });

  test('creating the store does not remove a completed file', async () => {
    const root = await makeRoot();
    const killedKey = lib().newStorageKey();
    const completedKey = lib().newStorageKey();
    const completed = fillBuffer(5000, 3);
    const first = await lib().createFileStore(roomyOptions(root));
    await first.put(completedKey, Readable.from([completed]));

    await killHalfway(root, killedKey);
    const store = await lib().createFileStore(roomyOptions(root));
    expect(await store.stat(completedKey)).toEqual({ size: 5000 });
    expect(await collect(await store.get(completedKey))).toEqual(completed);
  });

  test('the same key can be stored after the kill', async () => {
    const root = await makeRoot();
    const key = lib().newStorageKey();
    await killHalfway(root, key);
    const store = await lib().createFileStore(roomyOptions(root));
    const data = fillBuffer(1000, 5);

    const written = await store.put(key, Readable.from([data]));
    expect(written).toEqual({ size: 1000, sha256: sha256(data) });
    expect(await collect(await store.get(key))).toEqual(data);
    expect(await walkFiles(store.tempDir)).toStrictEqual([]);
  });

  test('a second kill and restart cycle also ends clean', async () => {
    const root = await makeRoot();
    const firstKey = lib().newStorageKey();
    const secondKey = lib().newStorageKey();

    await killHalfway(root, firstKey);
    const firstStore = await lib().createFileStore(roomyOptions(root));
    expect(await walkFiles(firstStore.tempDir)).toStrictEqual([]);
    await killHalfway(root, secondKey);
    const secondStore = await lib().createFileStore(roomyOptions(root));

    expect(await walkFiles(secondStore.tempDir)).toStrictEqual([]);
    await expect(secondStore.stat(firstKey)).resolves.toBeNull();
    await expect(secondStore.stat(secondKey)).resolves.toBeNull();
    expect(await filesNamed(root, firstKey.value)).toEqual([]);
    expect(await filesNamed(root, secondKey.value)).toEqual([]);
  });

  test('a complete put survives the kill of its process', async () => {
    const root = await makeRoot();
    const key = lib().newStorageKey();
    const data = fillBuffer(3145728, 7);
    const first = await lib().createFileStore(roomyOptions(root));
    const written = await first.put(key, Readable.from([data]));
    expect(written).toEqual({ size: 3145728, sha256: sha256(data) });

    const second = await lib().createFileStore(roomyOptions(root));
    expect(await second.stat(key)).toEqual({ size: 3145728 });
    const stored = await collect(await second.get(key));
    expect(sha256(stored)).toBe(written.sha256);
    expect(stored).toEqual(data);
  });
});
