import { mkdtempSync, mkdirSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRunState, readRunState, removeRunState } from './state';

// 4.B teardown/hang control and section 6 durable record: the globalSetup state file
// (endpoints + run id). The writer is createRunState, the reader is readRunState; the
// reader refuses a file of another run (stale file after a SIGKILL).

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function create(endpoints: Record<string, string> = { postgres: 'postgres://h:1/db' }) {
  const state = createRunState(endpoints);
  made.push(state.dir);
  return state;
}

describe('run state record', () => {
  it('lives in a fresh mkdtemp dir under the OS temp dir: dir 0700, file 0600', () => {
    const { dir, file } = create();
    expect(dir.startsWith(tmpdir())).toBe(true);
    expect(file.startsWith(dir)).toBe(true);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  it('the path is never fixed: two runs get different dirs and different run ids', () => {
    const a = create();
    const b = create();
    expect(a.dir).not.toBe(b.dir);
    expect(a.file).not.toBe(b.file);
    expect(a.runId).not.toBe(b.runId);
    expect(a.runId).toMatch(/\S{8,}/);
  });

  it('reader consumes what the writer wrote: endpoints come back for the same run id', () => {
    const { file, runId } = create({ postgres: 'postgres://h:5/x', rabbit: 'amqp://h:6' });
    const state = readRunState(file, runId);
    expect(state.runId).toBe(runId);
    expect(state.endpoints).toEqual({ postgres: 'postgres://h:5/x', rabbit: 'amqp://h:6' });
  });

  it('reader refuses a file written by a different run (stale state)', () => {
    const { file } = create();
    expect(() => readRunState(file, 'some-other-run-id')).toThrow();
  });

  it('stale-file fixture: a hand-written state from an old run is refused by the new run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stale-state-'));
    made.push(dir);
    const file = join(dir, 'state.json');
    writeFileSync(
      file,
      JSON.stringify({ runId: 'old-run', endpoints: { postgres: 'postgres://dead:1/x' } }),
    );
    expect(() => readRunState(file, 'new-run')).toThrow();
  });

  it('fails closed on a missing, malformed or run-id-less file, and on an empty expected id', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bad-state-'));
    made.push(dir);
    expect(() => readRunState(join(dir, 'nope.json'), 'x')).toThrow();
    const malformed = join(dir, 'malformed.json');
    writeFileSync(malformed, '{not json');
    expect(() => readRunState(malformed, 'x')).toThrow();
    const noRun = join(dir, 'norun.json');
    writeFileSync(noRun, JSON.stringify({ endpoints: {} }));
    expect(() => readRunState(noRun, 'x')).toThrow();
    expect(() => readRunState(noRun, undefined as unknown as string)).toThrow();
    const { file } = create();
    expect(() => readRunState(file, '')).toThrow();
  });

  it('removeRunState deletes the dir and the file', () => {
    const { dir, file } = create();
    removeRunState(dir);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(dir)).toBe(false);
  });

  it('removeRunState refuses a directory that is not a run-state dir (no recursive delete of arbitrary paths)', () => {
    const victim = mkdtempSync(join(tmpdir(), 'victim-'));
    made.push(victim);
    mkdirSync(join(victim, 'keep'));
    writeFileSync(join(victim, 'keep', 'data.txt'), 'important');
    try {
      removeRunState(victim);
    } catch {
      /* throwing is an acceptable refusal */
    }
    expect(existsSync(join(victim, 'keep', 'data.txt'))).toBe(true);
  });
});
