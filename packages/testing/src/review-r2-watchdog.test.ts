import { execFileSync } from 'node:child_process';
import { RUN_ID_ENV } from './config';
import { startRun, stopRun } from './run-containers';

// Reviewer round-2 red test for lane k (spec k-fix1.md, Ryuk cleanup), written against c225356.
// Written by the reviewer, not the author: do not weaken; a disagreement goes to the coordinator.
//
// K2-2 (durable process, reader = nobody). startRun spawns a detached run-watchdog.js per run
// that exits only when the process that called startRun is gone (or after 6 h, when it then
// removes the run's containers even though the run may still be alive). stopRun does not end
// it. Any process that calls startRun more than once (jest --watch re-runs globalSetup per
// re-run; a long-lived runner) therefore keeps one watchdog per finished run alive for up to
// 6 h. Property at the choke point (the run lifecycle): once stopRun returns, the watchdog
// of that run is gone within a bounded time. Docker-free: no service is started.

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

describe('K2-2:a finished run leaves no watchdog behind while its caller lives on', () => {
  it('after startRun + stopRun the run watchdog exits within 15 s', async () => {
    await startRun({});
    const runId = process.env[RUN_ID_ENV];
    expect(runId).toBeTruthy();
    // Precondition: the watchdog of this run was started (the test is not vacuous).
    let seen: string[] = [];
    for (let i = 0; i < 20 && seen.length === 0; i++) {
      seen = watchdogsOf(runId as string);
      if (seen.length === 0) await sleep(250);
    }
    expect(seen.length).toBe(1);
    await stopRun();
    const deadline = Date.now() + 15_000;
    let left = watchdogsOf(runId as string);
    while (left.length > 0 && Date.now() < deadline) {
      await sleep(500);
      left = watchdogsOf(runId as string);
    }
    expect(left).toEqual([]);
  }, 30_000);
});
