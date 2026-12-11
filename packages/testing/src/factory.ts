import { randomBytes } from 'node:crypto';
import { RUN_ID_ENV, STATE_FILE_ENV } from './config';
import { assertTestRuntime } from './guard';
import { readRunState, type Endpoints } from './state';

assertTestRuntime();

// The one factory through which every resource handle is created (spec 4.B, invariant B).
// Names come from here only: a random suffix plus a per-call counter, never caller input, so
// the createIsolatedX() functions take no parameter and two calls never share a name.

let counter = 0;

/** A fresh resource name: <prefix>_<random>_<per-call counter>. Lower-case, [a-z0-9_]. */
export function isolatedName(prefix: string): string {
  counter += 1;
  return `${prefix}_${randomBytes(6).toString('hex')}_${counter}`;
}

/**
 * The endpoints globalSetup published for THIS run. The expected run id comes from the
 * environment that globalSetup set; a state file of any other run is refused.
 */
export function runEndpoints(): Endpoints {
  const file = process.env[STATE_FILE_ENV];
  const runId = process.env[RUN_ID_ENV];
  if (!file || !runId) {
    throw new Error(
      `${STATE_FILE_ENV}/${RUN_ID_ENV} are not set: run this test through the integration jest ` +
        'config (its globalSetup starts the shared containers), not the unit config.',
    );
  }
  return readRunState(file, runId).endpoints;
}

// A killed jest parent does not kill its workers (they hold their own Ryuk session and their
// own containers). A worker therefore watches its parent and kills itself when it is gone, so
// Ryuk can reap everything that worker started. Armed once per worker process, only inside a
// jest worker, and never keeps the process alive.
let watching = false;
export function watchParent(): void {
  if (watching || process.env.JEST_WORKER_ID === undefined) return;
  watching = true;
  const parent = process.ppid;
  if (!parent || parent <= 1) return;
  const timer = setInterval(() => {
    try {
      process.kill(parent, 0);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ESRCH') {
        process.kill(process.pid, 'SIGKILL');
      }
    }
  }, 1000);
  timer.unref();
}
