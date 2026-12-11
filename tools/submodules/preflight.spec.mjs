import { test, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The specs run from the repository root (see tools/jest.config.cjs).
const script = join(process.cwd(), 'tools/submodules/preflight.mjs');

function withDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'preflight-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function run(...args) {
  const started = Date.now();
  const res = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', timeout: 10000 });
  return { ...res, seconds: (Date.now() - started) / 1000, text: `${res.stdout}${res.stderr}` };
}

test('an empty submodule directory stops the build with the clone command', () => {
  withDir((dir) => {
    const sub = join(dir, 'vendor', 'pdf-engine');
    mkdirSync(sub, { recursive: true });
    const res = run(sub);
    expect(res.status).not.toBe(0);
    expect(res.seconds).toBeLessThan(10);
    expect(res.text).toContain('git clone --recurse-submodules');
    expect(res.text).toContain('git submodule update --init --recursive');
    expect(res.text.toLowerCase()).not.toContain('failed to read dockerfile');
  });
});

test('the message names the directory that is empty', () => {
  withDir((dir) => {
    const sub = join(dir, 'vendor', 'pdf-engine');
    mkdirSync(sub, { recursive: true });
    expect(run(sub).text).toContain(sub);
  });
});

test('a directory that is missing is the same failure', () => {
  withDir((dir) => {
    const res = run(join(dir, 'nowhere'));
    expect(res.status).not.toBe(0);
    expect(res.text).toContain('git submodule update --init --recursive');
  });
});

test('a directory with a file in it passes and prints nothing on stderr', () => {
  withDir((dir) => {
    const sub = join(dir, 'engine');
    mkdirSync(sub);
    writeFileSync(join(sub, 'Dockerfile'), 'FROM scratch\n');
    const res = run(sub);
    expect(res.status).toBe(0);
    expect(res.stderr).toBe('');
  });
});

test('a directory that holds only the git link file of an uninitialised submodule is empty', () => {
  withDir((dir) => {
    const sub = join(dir, 'engine');
    mkdirSync(sub);
    writeFileSync(join(sub, '.git'), 'gitdir: ../.git/modules/engine\n');
    expect(run(sub).status).not.toBe(0);
  });
});

test('several directories: one empty among filled ones fails and names only the empty one', () => {
  withDir((dir) => {
    const full = join(dir, 'full');
    const empty = join(dir, 'empty');
    mkdirSync(full);
    mkdirSync(empty);
    writeFileSync(join(full, 'a.txt'), 'x');
    const res = run(full, empty);
    expect(res.status).not.toBe(0);
    expect(res.text).toContain(empty);
    expect(res.text).not.toContain(`${full}\n`);
  });
});
