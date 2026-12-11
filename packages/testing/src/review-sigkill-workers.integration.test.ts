import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Reviewer red test (pre-code; criterion 12, F10/F11). The frozen cleanup test SIGKILLs a
// child jest started with --runInBand, so every container lives in the killed process. The
// isolation tests REQUIRE --maxWorkers=2, and per-call Redis containers are started inside
// jest WORKER processes. SIGKILL of the jest parent does not kill its workers by itself; a
// worker that survives keeps its Ryuk session open, so its containers (and its database) stay
// alive past any bounded wait. Property: after SIGKILL of a multi-worker run, within 60 s, the
// worker processes are gone AND every container that run created is gone.

const packageDir = join(__dirname, '..');
const jestBin = require.resolve('jest/bin/jest', { paths: [packageDir] });
const FIXTURES = ['review-hold-a.fixture.ts', 'review-hold-b.fixture.ts'].map((f) =>
  join(__dirname, 'test-support', f),
);
const LABEL = 'org.testcontainers=true';

function labelled(): Map<string, string> {
  const out = execFileSync(
    'docker',
    ['ps', '-a', '--filter', `label=${LABEL}`, '--format', '{{.ID}} {{.Image}}'],
    { encoding: 'utf8', timeout: 30_000 },
  );
  return new Map(
    out
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split(' ') as [string, string]),
  );
}
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
async function waitFor(cond: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 500));
  }
  return true;
}

describe('RV10: SIGKILL of a multi-worker integration run leaves no worker and no container', () => {
  it('workers and their containers are gone within 60 s of SIGKILL to the jest parent', async () => {
    const hold = mkdtempSync(join(tmpdir(), 'review-sigkill-'));
    const before = labelled();
    const child = spawn(
      process.execPath,
      [
        jestBin,
        '--config',
        join(packageDir, 'jest.integration.config.js'),
        '--maxWorkers=2',
        '--forceExit',
        '--testMatch',
        ...FIXTURES,
      ],
      {
        cwd: packageDir,
        env: { ...process.env, NODE_ENV: 'test', REVIEW_HOLD_DIR: hold },
        stdio: 'ignore',
      },
    );
    let workerPids: number[] = [];
    let ours: string[] = [];
    try {
      const ready = await waitFor(
        () => existsSync(hold) && readdirSync(hold).filter((f) => f.endsWith('.json')).length >= 2,
        240_000,
      );
      expect(ready).toBe(true);
      const reports = readdirSync(hold).map(
        (f) => JSON.parse(readFileSync(join(hold, f), 'utf8')) as { pid: number; worker: string },
      );
      workerPids = reports.map((r) => r.pid);
      // Precondition: the run really used two worker processes, not the parent in band.
      expect(new Set(workerPids).size).toBe(2);
      expect(workerPids).not.toContain(child.pid);
      ours = [...labelled()]
        .filter(([id, image]) => !before.has(id) && !/ryuk/.test(image))
        .map(([id]) => id);
      expect(ours.length).toBeGreaterThanOrEqual(1); // the run's Postgres

      child.kill('SIGKILL');
      await new Promise<void>((r) =>
        child.exitCode !== null ? r() : child.once('exit', () => r()),
      );

      const workersGone = await waitFor(() => workerPids.every((p) => !alive(p)), 60_000);
      const containersGone = await waitFor(() => {
        const now = labelled();
        return ours.every((id) => !now.has(id));
      }, 60_000);
      expect({ workersGone, containersGone }).toEqual({ workersGone: true, containersGone: true });
    } finally {
      // Leave nothing behind whatever the verdict (the verdict is already recorded above).
      if (child.exitCode === null) child.kill('SIGKILL');
      for (const pid of workerPids) if (alive(pid)) process.kill(pid, 'SIGKILL');
      const left = ours.filter((id) => labelled().has(id));
      if (left.length) execFileSync('docker', ['rm', '-f', ...left], { timeout: 60_000 });
      rmSync(hold, { recursive: true, force: true });
    }
  }, 480_000);
});
