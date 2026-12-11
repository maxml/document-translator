import { execFileSync } from 'node:child_process';
import { RUN_ID_ENV } from './config';
import { startRun, stopRun } from './run-containers';

// Reviewer round-3 red test for lane k (spec k-fix2.md K2-2), written against 89be62c.
// Written by the reviewer, not the author: do not weaken; a disagreement goes to the coordinator.
//
// K3-2 (durable process, what the K2-2 fix moved). run-containers.ts keeps a run's watchdog
// alive when a container stop throws in stopRun ("If a stop throws it stays, so a later parent
// death still sweeps what is left"). The K2-2 fix then makes the NEXT startRun in the same
// process (a `jest --watch` re-run) SIGTERM that watchdog unconditionally, and the watchdog
// exits on SIGTERM without sweeping. The previous run's surviving containers then have no
// per-run reaper left; only the machine-wide Ryuk remains, which run-watchdog.js itself says
// is not enough on a shared machine. Property at the choke point (the run lifecycle): a
// watchdog whose run still has unstopped containers is not ended before it swept them.
// Docker-free: the failing container is a stand-in whose stop() throws.

const HANDLE_KEY = '__TESTKIT_RUN_HANDLE__';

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

describe('K3-2:a re-run does not end the watchdog of a run whose containers were not stopped', () => {
  it('stop fails in run 1, run 2 starts: run 1 keeps its watchdog', async () => {
    await startRun({});
    const first = process.env[RUN_ID_ENV] as string;
    expect(await waitFor(() => watchdogsOf(first).length === 1, 5000)).toBe(true);

    // Run 1 owns a container whose stop fails (docker hiccup, daemon timeout).
    const holder = globalThis as unknown as Record<string, { containers: unknown[] } | undefined>;
    expect(holder[HANDLE_KEY]).toBeDefined(); // not vacuous: the handle stopRun reads is this one
    holder[HANDLE_KEY]!.containers.push({
      stop: async () => {
        throw new Error('stop failed: docker hiccup');
      },
    });
    await expect(stopRun()).rejects.toThrow('docker hiccup');
    // By design (run-containers.ts) the watchdog stays after a failed stop.
    await sleep(1500);
    expect(watchdogsOf(first)).toHaveLength(1);

    await startRun({}); // the next `jest --watch` re-run in the same process
    const second = process.env[RUN_ID_ENV] as string;
    try {
      expect(second).not.toBe(first);
      await sleep(3000);
      // Run 1 still has an unstopped container: its reaper must still be there.
      expect(watchdogsOf(first)).toHaveLength(1);
    } finally {
      await stopRun();
    }
  }, 60_000);
});
