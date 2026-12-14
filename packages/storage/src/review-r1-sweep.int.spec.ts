import { makeRoot, removeRoots, roomyOptions, walkFiles, waitFor } from '../testing';

const { spawn } = require('node:child_process');
const fsp = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');

const lib = () => require('./index');

const TOTAL_BYTES = 8388608;
const HALF_BYTES = 4194304;

jest.setTimeout(120000);

async function readStartTime(pid: number): Promise<string> {
  const text = await fsp.readFile(`/proc/${pid}/stat`, 'utf8');
  return text.slice(text.lastIndexOf(')') + 2).trim().split(/\s+/)[19];
}

async function directorySize(dir: string): Promise<number> {
  let total = 0;
  for (const file of await walkFiles(dir)) {
    total += (await fsp.stat(path.join(dir, file)).catch(() => ({ size: 0 }))).size;
  }
  return total;
}

// A second live process that is half way through a put (testing/put-child.ts), killed only by its recorded pid and start time.
function startChild(root: string, keyValue: string) {
  const child = spawn(
    process.execPath,
    [
      '-r',
      path.resolve(__dirname, '../testing/workspace-resolve.cjs'),
      '-r',
      '@swc-node/register',
      path.resolve(__dirname, '../testing/put-child.ts'),
      root,
      keyValue,
      String(TOTAL_BYTES),
    ],
    {
      cwd: path.resolve(__dirname, '../../..'),
      env: Object.fromEntries(
        Object.entries({ PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, NODE_ENV: 'test' }).filter(
          ([, value]) => value !== undefined,
        ),
      ),
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const pid: number = child.pid;
  const identity = readStartTime(pid);
  identity.catch(() => undefined);
  let exited = false;
  let stderr = '';
  const exit = new Promise<void>((resolve) => child.once('exit', () => {
    exited = true;
    resolve();
  }));
  let tempDir = '';
  const half = new Promise<string>((resolve, reject) => {
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    readline.createInterface({ input: child.stdout }).on('line', (line: string) => {
      const message = JSON.parse(line);
      if (message.ready === true) tempDir = message.tempDir;
      if (message.half === true) resolve(tempDir);
    });
    child.once('exit', () => reject(new Error(`the put child exited early\n${stderr}`)));
  });
  half.catch(() => undefined);
  return {
    half,
    kill: async (): Promise<void> => {
      if (exited) return;
      const expected = await identity;
      if ((await readStartTime(pid)) !== expected) throw new Error(`pid ${pid} was reused; refusing to kill it`);
      process.kill(pid, 'SIGKILL');
      await exit;
    },
  };
}

describe('review r1: starting a store never removes the in-flight put of another live process', () => {
  let child: { kill: () => Promise<void> } | undefined;
  afterEach(async () => {
    await child?.kill();
    child = undefined;
  });
  afterAll(async () => {
    await removeRoots();
  });

  test('a store started on the same root while another process is half way through a put keeps that put\'s temporary file', async () => {
    const root = await makeRoot();
    const started = startChild(root, lib().newStorageKey().value);
    child = started;
    const childTempDir = await started.half;
    // The live writer's temporary file holds at least the half it reported (read before this process opens a store).
    await waitFor(async () => (await directorySize(childTempDir)) >= HALF_BYTES, 10000).catch(() => undefined);
    expect(await directorySize(childTempDir)).toBeGreaterThanOrEqual(HALF_BYTES);
    // Another process (a restarted worker or API on the shared volume) creates its store now.
    const restarted = await lib().createFileStore(roomyOptions(root));
    expect(restarted.tempDir).toBe(childTempDir);
    expect(await directorySize(restarted.tempDir)).toBeGreaterThanOrEqual(HALF_BYTES);
  });
});
