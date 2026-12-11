import { randomUUID } from 'node:crypto';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { assertTestRuntime } from './guard';

assertTestRuntime();

// The globalSetup -> worker record: the endpoints of the containers started once per run,
// plus a run id. The writer is createRunState (globalSetup), the reader is readRunState (the
// factory in every worker), the remover is removeRunState (globalTeardown).

const DIR_PREFIX = 'testkit-run-';
const FILE_NAME = 'state.json';

export type Endpoints = Record<string, string>;

export interface RunState {
  runId: string;
  dir: string;
  file: string;
}

export function createRunState(endpoints: Endpoints, runId: string = randomUUID()): RunState {
  // mkdtemp creates the directory with mode 0700 and an unpredictable name.
  const dir = mkdtempSync(join(tmpdir(), DIR_PREFIX));
  chmodSync(dir, 0o700);
  const file = join(dir, FILE_NAME);
  writeFileSync(file, JSON.stringify({ runId, endpoints }), { mode: 0o600, flag: 'wx' });
  chmodSync(file, 0o600);
  return { runId, dir, file };
}

/**
 * Read the state of the CURRENT run. Fails closed: a missing or empty expected id, a missing
 * or malformed file, a file without a run id, or a file written by another run (a stale file
 * left by a killed run) all throw.
 */
export function readRunState(
  file: string,
  expectedRunId: string,
): { runId: string; endpoints: Endpoints } {
  if (typeof expectedRunId !== 'string' || expectedRunId === '') {
    throw new Error('readRunState: the expected run id is empty');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`readRunState: cannot read run state at ${file}: ${(err as Error).message}`, {
      cause: err,
    });
  }
  const record = parsed as { runId?: unknown; endpoints?: unknown } | null;
  if (!record || typeof record.runId !== 'string' || record.runId === '') {
    throw new Error('readRunState: the state file carries no run id');
  }
  if (record.runId !== expectedRunId) {
    throw new Error('readRunState: the state file belongs to a different run (stale state)');
  }
  const endpoints = record.endpoints;
  if (!endpoints || typeof endpoints !== 'object' || Array.isArray(endpoints)) {
    throw new Error('readRunState: the state file carries no endpoints');
  }
  return { runId: record.runId, endpoints: endpoints as Endpoints };
}

/** Delete a run-state directory. Refuses anything that is not exactly one (never recursive). */
export function removeRunState(dir: string): void {
  const real = realpathSync(dir);
  if (
    !basename(real).startsWith(DIR_PREFIX) ||
    dirname(real) !== realpathSync(tmpdir()) ||
    readdirSync(real).join('\n') !== FILE_NAME
  ) {
    throw new Error(`removeRunState: ${dir} is not a run-state directory; not deleting it`);
  }
  unlinkSync(join(real, FILE_NAME));
  rmdirSync(real);
}
