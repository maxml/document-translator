import { test, expect } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, writeFileSync, renameSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

const repo = process.cwd();
const script = join(repo, 'tools/arch/fenced-writes.mjs');
const fixtures = join(repo, 'tools/arch/fixtures');

// Run the checker on a root and parse its JSON report.
function run(root) {
  const r = spawnSync(process.execPath, [script, '--root', root], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
  });
  let report;
  try {
    report = JSON.parse(r.stdout);
  } catch (e) {
    throw new Error(`unparsable stdout: ${r.stdout}\nstderr: ${r.stderr}`);
  }
  return { status: r.status, report };
}

function scratch() {
  return mkdtempSync(join(tmpdir(), 'fenced-writes-'));
}

// Write a file (and its directories) under a root.
function put(root, rel, text) {
  const file = join(root, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text + '\n');
}

// Run fn with a scratch dir that is always removed.
function withScratch(fn) {
  const dir = scratch();
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const failing = [
  ['plain-turn-row', 'apps/worker/src/turns/handler.mjs', 'unfenced-write'],
  ['event-outside-fence', 'apps/worker/src/events/handler.mjs', 'unfenced-write'],
  ['unnamed-table', 'apps/worker/src/future/handler.mjs', 'unfenced-write'],
  ['testing-constructor', 'apps/worker/src/testing/handler.mjs', 'testing-constructor-import'],
  ['env-duration', 'apps/worker/src/poll/handler.mjs', 'env-duration'],
];

test('each failing fixture exits non-zero and names its file with the right rule', () => {
  for (const [name, file, rule] of failing) {
    const { status, report } = run(join(fixtures, 'unfenced-write', name));
    expect(status).toBe(1);
    expect(report.violations).toContainEqual({ file, rule });
    expect(report.violations.filter((v) => v.file !== file)).toEqual([]);
  }
});

test('the passing fixture exits 0 with no violations and prints the five exceptions', () => {
  const { status, report } = run(join(fixtures, 'fenced-write-ok'));
  expect(status).toBe(0);
  expect(report.violations).toEqual([]);
  expect(report.exceptions.map((e) => e.id).sort()).toEqual([
    'delivery-counts',
    'job-deadline-reaper',
    'memo-claim',
    'run-reaper',
    'upload-receiving',
  ]);
  for (const e of report.exceptions) {
    expect(typeof e.reason).toBe('string');
    expect(e.reason.length).toBeGreaterThan(0);
    expect(typeof e.guard).toBe('string');
    expect(e.guard.length).toBeGreaterThan(0);
    expect(Array.isArray(e.paths)).toBe(true);
    expect(e.paths.length).toBeGreaterThan(0);
    for (const p of e.paths) expect(typeof p).toBe('string');
  }
});

const exceptionFiles = [
  ['memo-claim', 'packages/memo/src/claim.mjs'],
  ['run-reaper', 'packages/runs/src/reaper/close-runs.mjs'],
  ['upload-receiving', 'packages/uploads/src/receiving/receive.mjs'],
  ['delivery-counts', 'apps/worker/src/runtime/counts.mjs'],
  ['job-deadline-reaper', 'apps/worker/src/runtime/reaper/job-reaper.mjs'],
];

test('every exception is the only reason its file passes', () => {
  for (const [id, rel] of exceptionFiles) {
    withScratch((dir) => {
      const root = join(dir, 'root');
      cpSync(join(fixtures, 'fenced-write-ok'), root, { recursive: true });
      const ok = run(root);
      expect(ok.status).toBe(0);
      expect(ok.report.exceptions.map((e) => e.id)).toContain(id);
      const target = 'apps/worker/src/moved/handler.mjs';
      mkdirSync(join(root, dirname(target)), { recursive: true });
      renameSync(join(root, rel), join(root, target));
      const moved = run(root);
      expect(moved.status).toBe(1);
      expect(moved.report.violations).toContainEqual({ file: target, rule: 'unfenced-write' });
    });
  }
});

test('the real tree passes and a fenced write to any table passes', () => {
  const real = run(repo);
  expect(real.status).toBe(0);
  expect(real.report.violations).toEqual([]);
  withScratch((dir) => {
    put(dir, 'apps/worker/src/x/handler.mjs', [
      'await queue.fencedWrite(held, async (f) => {',
      '  await f.$executeRaw`INSERT INTO brand_new_table (id) VALUES (1)`;',
      '  await f.$queryRaw`SELECT append_job_event(1)`;',
      '}, { rows: 2 });',
    ].join('\n'));
    const r = run(dir);
    expect(r.status).toBe(0);
    expect(r.report.violations).toEqual([]);
  });
});

const spellings = [
  ["import { makeFencedTx } from '@document-translator/queue/testing';", 'testing-constructor-import'],
  ["const t = require('@document-translator/queue/testing.ts');", 'testing-constructor-import'],
  ["const t = await import('@document-translator/ledger/src/testing');", 'testing-constructor-import'],
  ["import { makeFencedTx } from '../../../../packages/ledger/testing.js';", 'testing-constructor-import'],
  ['const a = process.env.JOB_TIMEOUT;', 'env-duration'],
  ["const a = process.env['SOME_DEADLINE_S'];", 'env-duration'],
  ['const a = Number(process.env.RETRY_BACKOFF_S);', 'env-duration'],
  ['const a = process.env.UNIT_FAILURE_MAX;', null],
  ['const a = process.env.NODE_ENV;', null],
];

test('spellings of the test-only constructor import and of the environment read are all caught', () => {
  for (const [text, rule] of spellings) {
    withScratch((dir) => {
      put(dir, 'apps/worker/src/y/handler.mjs', text);
      const r = run(dir);
      if (rule === null) {
        expect(r.status).toBe(0);
        expect(r.report.violations).toEqual([]);
      } else {
        expect(r.status).toBe(1);
        expect(r.report.violations).toContainEqual({ file: 'apps/worker/src/y/handler.mjs', rule });
      }
    });
  }
});

test('a plain write in a test file or under packages/queue is not reported', () => {
  withScratch((dir) => {
    const write = 'await db.$executeRaw`DELETE FROM turns`;';
    put(dir, 'apps/worker/src/z/handler.spec.mjs', write);
    put(dir, 'apps/worker/src/z/test/helper.mjs', write);
    put(dir, 'packages/queue/src/inner.mjs', write);
    const r = run(dir);
    expect(r.status).toBe(0);
    expect(r.report.violations).toEqual([]);
  });
});

test('a plain write in an ordinary package file is reported with the file named', () => {
  withScratch((dir) => {
    const file = 'packages/other/src/store.mjs';
    put(dir, file, "await db.turn.create({ data: { text: 'x' } });");
    const bad = run(dir);
    expect(bad.status).toBe(1);
    expect(bad.report.violations).toContainEqual({ file, rule: 'unfenced-write' });
    put(dir, file, [
      'await queue.fencedWrite(held, async (f) => {',
      "  await f.turn.create({ data: { text: 'x' } });",
      '}, { rows: 1 });',
    ].join('\n'));
    const good = run(dir);
    expect(good.status).toBe(0);
    expect(good.report.violations).toEqual([]);
  });
});
