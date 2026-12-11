import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { RabbitMQContainer } from '@testcontainers/rabbitmq';
import type { StartedTestContainer } from 'testcontainers';
import { RUN_ID_ENV, RUN_LABEL, STARTUP_TIMEOUT_MS, STATE_FILE_ENV } from './config';
import { assertTestRuntime } from './guard';
import { POSTGRES_IMAGE, RABBITMQ_IMAGE } from './image-refs';
import { createRunState, removeRunState, type Endpoints } from './state';

assertTestRuntime();

// The once-per-run part of the isolation design (spec 4.B): one Postgres container and (when
// asked) one RabbitMQ container per jest run, started by globalSetup in the jest parent, and
// their endpoints published to the workers through the run-state file. The per-file isolation
// (one database / one vhost per call) happens in the workers, see postgres.ts and rabbit.ts.
// Redis is not here: it is one container per call.
//
// Ryuk stays on (assertTestRuntime refuses TESTCONTAINERS_RYUK_DISABLED), so a SIGKILLed
// parent still has its containers removed.

export interface RunServices {
  postgres?: boolean;
  rabbit?: boolean;
}

interface RunHandle {
  containers: StartedTestContainer[];
  stateDir: string;
}

const HANDLE_KEY = '__TESTKIT_RUN_HANDLE__';
const holder = globalThis as unknown as Record<string, RunHandle | undefined>;

// Detached, outlives a SIGKILLed parent: removes this run's labelled containers (see
// run-watchdog.js for why Ryuk alone is not enough). Its lifetime is the run's: stopRun ends it,
// and so does the death of this process. At most one per process (re-runs of globalSetup in a
// long-lived process, `jest --watch`, stop the previous one first).
const WATCHDOG_KEY = '__TESTKIT_RUN_WATCHDOG__';
const watchdogHolder = globalThis as unknown as Record<string, ChildProcess | undefined>;

function stopWatchdog(): void {
  const child = watchdogHolder[WATCHDOG_KEY];
  delete watchdogHolder[WATCHDOG_KEY];
  if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
}

// A watchdog whose run still has unstopped containers is never ended by us: it is handed over
// to its own lifetime (the parent's death sweeps that run id and exits), so the next startRun in
// this process cannot take the reaper away from a run whose stop failed. It leaves the current
// slot, so stopWatchdog() only ever ends the watchdog of a run that is really clean.
function retainWatchdog(): void {
  delete watchdogHolder[WATCHDOG_KEY];
}

// Stops containers; true when every stop succeeded.
async function stopAll(containers: StartedTestContainer[]): Promise<boolean> {
  const results = await Promise.allSettled(containers.map((c) => c.stop()));
  return results.every((r) => r.status === 'fulfilled');
}

function startWatchdog(runId: string): void {
  stopWatchdog();
  const child = spawn(
    process.execPath,
    [join(__dirname, 'run-watchdog.js'), String(process.pid), RUN_LABEL, runId],
    { detached: true, stdio: 'ignore' },
  );
  child.unref();
  watchdogHolder[WATCHDOG_KEY] = child;
}

export async function startRun(services: RunServices): Promise<void> {
  const containers: StartedTestContainer[] = [];
  const runId = randomUUID();
  // Set before any container starts: workers inherit it, and redis.ts labels with it.
  process.env[RUN_ID_ENV] = runId;
  // A previous run of this process that was never stopped (a watch re-run): its watchdog ends
  // only after its containers are stopped; if they cannot be, it stays as that run's reaper.
  const previous = holder[HANDLE_KEY];
  if (previous) {
    delete holder[HANDLE_KEY];
    removeRunState(previous.stateDir);
    if (!(await stopAll(previous.containers))) retainWatchdog();
  }
  startWatchdog(runId);
  try {
    const endpoints: Endpoints = {};
    if (services.postgres) {
      const postgres = await new PostgreSqlContainer(POSTGRES_IMAGE)
        .withLabels({ [RUN_LABEL]: runId })
        .withStartupTimeout(STARTUP_TIMEOUT_MS)
        .start();
      containers.push(postgres);
      endpoints.postgresAdmin = postgres.getConnectionUri();
    }
    if (services.rabbit) {
      const rabbit = await new RabbitMQContainer(RABBITMQ_IMAGE)
        .withLabels({ [RUN_LABEL]: runId })
        .withStartupTimeout(STARTUP_TIMEOUT_MS)
        .start();
      containers.push(rabbit);
      const host = rabbit.getHost();
      endpoints.rabbitAmqp = `amqp://guest:guest@${host}:${rabbit.getMappedPort(5672)}`;
      endpoints.rabbitManagement = `http://guest:guest@${host}:${rabbit.getMappedPort(15672)}`;
    }
    const state = createRunState(endpoints, runId);
    holder[HANDLE_KEY] = { containers, stateDir: state.dir };
    // Workers are forked after globalSetup, so they inherit these.
    process.env[STATE_FILE_ENV] = state.file;
  } catch (err) {
    delete process.env[RUN_ID_ENV];
    if (await stopAll(containers)) stopWatchdog();
    else retainWatchdog();
    throw err;
  }
}

export async function stopRun(): Promise<void> {
  const handle = holder[HANDLE_KEY];
  delete holder[HANDLE_KEY];
  delete process.env[STATE_FILE_ENV];
  delete process.env[RUN_ID_ENV];
  if (!handle) {
    stopWatchdog();
    return;
  }
  removeRunState(handle.stateDir);
  // The watchdog ends once the containers are really stopped. If a stop throws it stays, so a
  // later parent death still sweeps what is left, and the next startRun does not end it.
  const stopped = await Promise.allSettled(handle.containers.map((c) => c.stop()));
  const failed = stopped.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) {
    retainWatchdog();
    throw failed.reason;
  }
  stopWatchdog();
}
