import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// criterion 12 (F10): after a clean run and after a jest process killed with SIGKILL
// mid-run, no testcontainers of that run remain (Ryuk removes them), within a bounded poll.
// After the killed run a new run passes with its OWN mkdtemp state path and does not read
// the stale one; the state dir of a clean run is gone after the run.
//
// Deviation from the literal spec filter (documented in tests-report.md): the poll watches
// the container IDs THIS test caused (set difference of `docker ps -a` before/after,
// excluding the reaper image itself), not "no container with the label at all", because
// other runs on the shared machine legitimately own labelled containers at the same time.

const packageDir = join(__dirname, '..');
const jestBin = require.resolve('jest/bin/jest', { paths: [packageDir] });
const FIXTURE = join(__dirname, 'test-support', 'hold.fixture.ts');
const LABEL = 'org.testcontainers=true';

function docker(args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', timeout: 30_000 });
}
function labelled(): Map<string, string> {
  const out = docker(['ps', '-a', '--filter', `label=${LABEL}`, '--format', '{{.ID}} {{.Image}}']);
  return new Map(
    out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [id, image] = l.split(' ') as [string, string];
        return [id, image];
      }),
  );
}
async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}
async function waitFor(cond: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!cond()) {
    if (Date.now() > deadline)
      throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(500);
  }
}

function childJest(mode: 'hold' | 'ping', report: string) {
  return spawn(
    process.execPath,
    [
      jestBin,
      '--config',
      join(packageDir, 'jest.integration.config.js'),
      '--testMatch',
      FIXTURE,
      '--runInBand',
      '--forceExit',
    ],
    {
      cwd: packageDir,
      env: { ...process.env, HOLD_MODE: mode, HOLD_REPORT_FILE: report, NODE_ENV: 'test' },
      stdio: 'ignore',
    },
  );
}

describe('criterion 12: cleanup and stale state', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'cleanup-it-'));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it('a SIGKILLed run leaves no container of its own; a following run passes with a new state path and cleans it up', async () => {
    const before = labelled();
    const report1 = join(scratch, 'run1.json');
    const killed = childJest('hold', report1);
    let staleState: string | null;
    try {
      await waitFor(() => existsSync(report1), 240_000, 'the first run to hold its containers');
      staleState = (JSON.parse(readFileSync(report1, 'utf8')) as { statePath: string | null })
        .statePath;
      const during = labelled();
      const ours = [...during].filter(([id, image]) => !before.has(id) && !/ryuk/.test(image));
      expect(ours.length).toBeGreaterThanOrEqual(1); // a Postgres
      killed.kill('SIGKILL');
      await new Promise<void>((resolve) => killed.once('exit', () => resolve()));

      // Bounded poll (60 s), not an immediate check.
      const ids = ours.map(([id]) => id);
      await waitFor(
        () => {
          const now = labelled();
          return ids.every((id) => !now.has(id));
        },
        60_000,
        'Ryuk to remove the killed run containers',
      );
    } finally {
      if (killed.exitCode === null) killed.kill('SIGKILL');
    }

    // A new run passes, on its own state path, without reading the stale one.
    const report2 = join(scratch, 'run2.json');
    const beforeSecond = labelled();
    const second = childJest('ping', report2);
    const code = await new Promise<number | null>((resolve) =>
      second.once('exit', (c) => resolve(c)),
    );
    expect(code).toBe(0);
    // Clean run: its containers are gone too (bounded poll).
    await waitFor(
      () =>
        [...labelled()].filter(([id, image]) => !beforeSecond.has(id) && !/ryuk/.test(image))
          .length === 0,
      60_000,
      'the clean run containers to disappear',
    );
    const freshState = (JSON.parse(readFileSync(report2, 'utf8')) as { statePath: string | null })
      .statePath;
    expect(freshState).toBeTruthy();
    expect(freshState).not.toBe(staleState);
    // The state dir of a clean run is gone after the run.
    expect(existsSync(dirname(freshState as string))).toBe(false);
    if (staleState) rmSync(dirname(staleState), { recursive: true, force: true });
  }, 480_000);
});
