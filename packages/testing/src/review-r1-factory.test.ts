import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUN_ID_ENV, STATE_FILE_ENV } from './config';
import { runEndpoints } from './factory';

// Reviewer round-1 reader test (spec k-testing.md section 6, run-state record). The frozen
// state.test.ts tests readRunState() in isolation; nothing tested that the PRODUCTION reader,
// runEndpoints() in every worker, passes the run id from the environment and not one read back
// from the file itself. Mutation: `readRunState(file, <runId parsed from the same file>)` kept
// every other test green. Written by the reviewer: do not weaken.

describe('K1-4:runEndpoints() reads the record of THIS run only', () => {
  const dir = mkdtempSync(join(tmpdir(), 'review-r1-state-'));
  const saved = { file: process.env[STATE_FILE_ENV], runId: process.env[RUN_ID_ENV] };
  afterEach(() => {
    for (const [key, value] of [
      [STATE_FILE_ENV, saved.file],
      [RUN_ID_ENV, saved.runId],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function plant(name: string, runId: string): string {
    const file = join(dir, name);
    writeFileSync(file, JSON.stringify({ runId, endpoints: { postgresAdmin: `pg://${runId}` } }));
    return file;
  }

  it('control: the file of the current run is read and its endpoints come back', () => {
    process.env[STATE_FILE_ENV] = plant('current.json', 'run-current');
    process.env[RUN_ID_ENV] = 'run-current';
    expect(runEndpoints()).toEqual({ postgresAdmin: 'pg://run-current' });
  });

  it('a stale file left by a killed run is refused, never read as this run', () => {
    process.env[STATE_FILE_ENV] = plant('stale.json', 'run-killed');
    process.env[RUN_ID_ENV] = 'run-current';
    expect(() => runEndpoints()).toThrow(/different run|stale/);
  });

  it('no run id in the environment: refused (fail closed)', () => {
    process.env[STATE_FILE_ENV] = plant('noid.json', 'run-current');
    delete process.env[RUN_ID_ENV];
    expect(() => runEndpoints()).toThrow();
  });
});
