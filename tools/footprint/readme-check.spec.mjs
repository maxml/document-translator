import { test, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The specs run from the repository root (see tools/jest.config.cjs).
const script = join(process.cwd(), 'tools/footprint/readme-check.mjs');

const MACHINE = '8 cores, 16 GB, Example CPU';

function record(over = {}) {
  return JSON.stringify({
    measured_at: '2026-01-01T00:00:00Z',
    machine: MACHINE,
    peak_memory_mb: 1234,
    disk_mb: 5678,
    first_build_seconds: 321,
    ...over,
  });
}

function readme(over = {}) {
  const v = { mem: 1234, disk: 5678, build: 321, machine: MACHINE, ...over };
  return `# Project\n\nFootprint: peak memory ${v.mem} MB, disk ${v.disk} MB, first build ${v.build} s, measured on ${v.machine}.\n`;
}

function withTree(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'footprint-'));
  try {
    for (const [name, text] of Object.entries(files)) {
      const path = join(dir, name);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, text);
    }
    const res = spawnSync(process.execPath, [script, '--root', dir], { encoding: 'utf8' });
    return fn({ ...res, text: `${res.stdout}${res.stderr}` });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the README states the three numbers and the machine of the latest record', () => {
  withTree(
    { 'README.md': readme(), 'docs/evidence/footprint/2026-01-01T000000Z.json': record() },
    (res) => {
      expect(res.text).toMatch(/README matches 2026-01-01T000000Z\.json/);
      expect(res.status).toBe(0);
    },
  );
});

test.each([
  ['peak memory', { mem: 999 }, '999'],
  ['disk', { disk: 1 }, '5678'],
  ['first build', { build: 5 }, '321'],
  ['machine', { machine: 'another machine' }, 'machine'],
])('a README with a different %s fails and names it', (name, over, mention) => {
  withTree(
    { 'README.md': readme(over), 'docs/evidence/footprint/2026-01-01T000000Z.json': record() },
    (res) => {
      expect(res.status).not.toBe(0);
      expect(res.text).toContain(name);
      expect(res.text).toContain(mention);
    },
  );
});

test('only the latest record counts: a README that matches an older record fails', () => {
  withTree(
    {
      'README.md': readme(),
      'docs/evidence/footprint/2026-01-01T000000Z.json': record(),
      'docs/evidence/footprint/2026-02-01T000000Z.json': record({ peak_memory_mb: 2000 }),
    },
    (res) => {
      expect(res.status).not.toBe(0);
      expect(res.text).toContain('peak memory');
    },
  );
});

test('no record at all fails', () => {
  withTree({ 'README.md': readme() }, (res) => {
    expect(res.status).not.toBe(0);
    expect(res.text).toMatch(/no record/);
  });
});

test('a record without a number fails and names the field', () => {
  withTree(
    {
      'README.md': readme(),
      'docs/evidence/footprint/2026-01-01T000000Z.json': record({ disk_mb: null }),
    },
    (res) => {
      expect(res.status).not.toBe(0);
      expect(res.text).toContain('disk_mb');
    },
  );
});
