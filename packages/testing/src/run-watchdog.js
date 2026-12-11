'use strict';
// Detached per-run reaper, started by run-containers.ts (startRun). Plain CommonJS on purpose:
// it is run by `node`, not by ts-jest.
//
// Why it exists: Ryuk is a machine-wide singleton. testcontainers reuses a Ryuk container that
// another process already started and only prunes when EVERY connection to it is gone, so when
// other test runs share the machine a SIGKILLed run keeps its containers for as long as any of
// them is alive. This watchdog removes exactly the containers that carry this run's label as
// soon as the jest parent is gone. Ryuk stays on as the backstop (guard.ts refuses to disable it).
//
// argv: <parent pid> <run label key> <run id>
const { execFileSync } = require('node:child_process');

const [parentArg, labelKey, runId] = process.argv.slice(2);
const parent = Number(parentArg);
if (!Number.isInteger(parent) || parent <= 1 || !labelKey || !runId) process.exit(2);

// Lifetime: bound to the run and to its parent, never to the clock. stopRun ends this process
// with SIGTERM (the run's containers are already stopped, nothing to sweep); otherwise it ends
// after the parent is gone and the sweeps below ran. No wall-clock timer may remove containers
// of a run whose parent is still alive.
process.on('SIGTERM', () => process.exit(0));

function parentAlive() {
  try {
    process.kill(parent, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function sweep() {
  try {
    const ids = execFileSync('docker', ['ps', '-aq', '--filter', `label=${labelKey}=${runId}`], {
      encoding: 'utf8',
      timeout: 30000,
    })
      .split('\n')
      .filter(Boolean);
    if (ids.length > 0) {
      execFileSync('docker', ['rm', '-f', '-v', ...ids], { stdio: 'ignore', timeout: 60000 });
    }
  } catch {
    // docker unavailable or a container already gone: the next sweep retries.
  }
}

const timer = setInterval(() => {
  if (parentAlive()) return;
  clearInterval(timer);
  // Workers are killed by their own parent watch within a second; sweep again for containers
  // that were still starting when the parent died.
  sweep();
  setTimeout(sweep, 3000);
  setTimeout(sweep, 10000).unref();
  setTimeout(() => process.exit(0), 10500);
}, 1000);
