const { spawnSync } = require('node:child_process');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '../../..');
const LABEL = 'label=com.document-translator.e2e=dt017';
const LONG_TIMEOUT = 900000;

function childEnv(): Record<string, string | undefined> {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    DOCKER_CONFIG: process.env.DOCKER_CONFIG ?? `${process.env.HOME}/.docker`,
    ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}),
  };
}

interface RunResult { status: number | null; stdout: string; stderr: string; out: string }

function run(args: string[]): RunResult {
  const r = spawnSync('bash', [path.join(repoRoot, 'packages/storage/e2e/run.sh'), ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 840000,
    maxBuffer: 64 * 1024 * 1024,
    env: childEnv(),
  });
  const stdout = String(r.stdout ?? '');
  const stderr = String(r.stderr ?? '');
  return { status: r.status, stdout, stderr, out: stdout + stderr };
}

function leftovers(): string[] {
  const queries = [
    ['ps', '-aq', '--filter', LABEL],
    ['volume', 'ls', '-q', '--filter', LABEL],
  ];
  return queries.flatMap((args) => {
    const r = spawnSync('docker', args, { encoding: 'utf8', env: childEnv() });
    if (r.status !== 0) {
      throw new Error(`docker ${args[0]} failed: ${String(r.stderr).slice(-500)}`);
    }
    return String(r.stdout).split('\n').map((l) => l.trim()).filter((l) => l !== '');
  });
}

function expectStatusZero(r: RunResult): void {
  expect({ status: r.status, out: r.out.slice(-4000) }).toEqual(expect.objectContaining({ status: 0 }));
}

function expectLine(r: RunResult, re: RegExp): void {
  expect({ matched: re.test(r.out), pattern: String(re), out: r.out.slice(-4000) }).toEqual(
    expect.objectContaining({ matched: true }),
  );
}

describe('the restart script returns the bytes it wrote and the fresh volume script lets the service user create read and delete a file', () => {
  let restartRun: RunResult | undefined;

  beforeAll(() => {
    const info = spawnSync('docker', ['info'], { encoding: 'utf8', env: childEnv() });
    if (info.status !== 0) {
      throw new Error('docker is not available to this test');
    }
  });

  test('run.sh exits 0 and prints the same sha-256 before and after the restart', () => {
    const r = run([]);
    restartRun = r;
    expectStatusZero(r);
    const put = /^put sha256: ([0-9a-f]{64})$/m.exec(r.out);
    const read = /^read after restart sha256: ([0-9a-f]{64})$/m.exec(r.out);
    expect(put).not.toBeNull();
    expect(read).not.toBeNull();
    expect(read?.[1]).toBe(put?.[1]);
    expect(leftovers()).toEqual([]);
  }, LONG_TIMEOUT);

  test('run.sh shows the refusal on a real full disk', () => {
    if (restartRun === undefined) {
      throw new Error('the first test did not run, so there is no script output to check');
    }
    expectLine(restartRun, /^tmpfs full disk: refused storage_full, files written: 0$/m);
  });

  test('run.sh --fresh-volume exits 0 and the service user works on both new volumes', () => {
    const r = run(['--fresh-volume']);
    expectStatusZero(r);
    expectLine(r, /^service user uid: 10001$/m);
    expectLine(r, /^fresh volume uploaded_files: create ok, read ok, delete ok$/m);
    expectLine(r, /^fresh volume produced_files: create ok, read ok, delete ok$/m);
    expect(leftovers()).toEqual([]);
  }, LONG_TIMEOUT);
});
