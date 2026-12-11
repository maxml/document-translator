import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUN_ID_ENV, RUN_LABEL } from './config';
import { startRun, stopRun } from './run-containers';

// Lifetime of the per-run watchdog (spec k-fix2.md R2-2), Docker-free:
// - a second startRun in the same process stops the previous run's watchdog (jest --watch
//   re-runs globalSetup without a process restart);
// - no wall-clock timer ever removes the containers of a live run.

function watchdogsOf(runId: string): string[] {
  const out = execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' });
  return out
    .split('\n')
    .filter((l) => l.includes('run-watchdog.js') && l.includes(runId))
    .map((l) => l.trim());
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!check() && Date.now() < deadline) await sleep(250);
  return check();
}

describe('watchdog lifetime', () => {
  it('a second startRun stops the previous run watchdog; exactly one is alive', async () => {
    await startRun({});
    const first = process.env[RUN_ID_ENV] as string;
    expect(await waitFor(() => watchdogsOf(first).length === 1, 5000)).toBe(true);

    await startRun({}); // no stopRun in between: a watch re-run
    const second = process.env[RUN_ID_ENV] as string;
    expect(second).not.toBe(first);
    try {
      expect(await waitFor(() => watchdogsOf(second).length === 1, 5000)).toBe(true);
      expect(await waitFor(() => watchdogsOf(first).length === 0, 15_000)).toBe(true);
    } finally {
      await stopRun();
    }
    expect(await waitFor(() => watchdogsOf(second).length === 0, 15_000)).toBe(true);
  }, 60_000);

  describe('a live run is never swept', () => {
    let dir: string;
    let child: ChildProcess | undefined;

    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'watchdog-live-'));
    });
    afterEach(() => {
      child?.kill('SIGKILL');
      child = undefined;
      rmSync(dir, { recursive: true, force: true });
    });

    it('days of (fake) wall-clock with a live parent: docker is never called', async () => {
      const log = join(dir, 'docker.log');
      // Fake docker: records every call; `ps` reports one container so a sweep would remove it.
      writeFileSync(
        join(dir, 'docker'),
        `#!/bin/sh\necho "$@" >> "${log}"\nif [ "$1" = ps ]; then echo deadbeef; fi\n`,
      );
      chmodSync(join(dir, 'docker'), 0o755);
      // Preload: the clock runs 100000 times faster than the real one (4 s become > 100 h), so
      // any wall-clock lifetime limit is crossed within the test.
      writeFileSync(
        join(dir, 'skew.js'),
        'const real = Date.now.bind(Date);\nconst t0 = real();\n' +
          'Date.now = () => real() + (real() - t0) * 100000;\n',
      );
      const runId = `live-${process.pid}-${Date.now()}`;
      child = spawn(
        process.execPath,
        [
          '-r',
          join(dir, 'skew.js'),
          join(__dirname, 'run-watchdog.js'),
          String(process.pid), // the parent is this jest worker: alive for the whole test
          RUN_LABEL,
          runId,
        ],
        { stdio: 'ignore', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } },
      );
      const exited = new Promise<boolean>((resolve) => child!.once('exit', () => resolve(true)));
      // The watchdog polls once a second: give it several polls.
      const early = await Promise.race([exited, sleep(4000).then(() => false)]);
      expect(early).toBe(false); // still running
      let calls = '';
      try {
        calls = readFileSync(log, 'utf8');
      } catch {
        // no docker call at all is fine
      }
      expect(calls).not.toMatch(/\brm\b/);
      expect(calls).toBe('');
    }, 20_000);
  });
});
