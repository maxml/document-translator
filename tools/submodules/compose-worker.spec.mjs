import { test, expect } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';

const repo = process.cwd();
const check = join(repo, 'tools/submodules/compose-check.mjs');

// Run the compose check against a directory
function runCheck(dir) {
  return spawnSync(process.execPath, [check, '--dir', dir], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
  });
}

// Worker service definition from the compose fragment
function worker() {
  return parse(readFileSync(join(repo, 'compose/worker.yml'), 'utf8')).services.worker;
}

// Read the health.probe label (mapping or array form)
function label(service) {
  const labels = service.labels;
  if (Array.isArray(labels)) {
    const prefix = 'health.probe=';
    const entry = labels.map(String).find((l) => l.startsWith(prefix));
    return entry === undefined ? undefined : entry.slice(prefix.length);
  }
  return labels ? labels['health.probe'] : undefined;
}

test('the compose check passes on the compose directory', () => {
  const res = runCheck(join(repo, 'compose'));
  expect({ status: res.status, out: res.stdout + res.stderr }).toMatchObject({ status: 0 });
});

test('the worker declares the named readiness probe and its own container healthcheck', () => {
  const svc = worker();
  expect(label(svc)).toBe('check:worker');
  const hc = svc.healthcheck;
  expect(hc).toEqual(expect.any(Object));
  expect(hc.test).toBeTruthy();
  expect(['string', 'object']).toContain(typeof hc.test);
  expect(hc.test.length).toBeGreaterThan(0);
});

test('the worker gets the stop grace period of the deadlines table', () => {
  const grace = worker().stop_grace_period;
  expect(typeof grace).toBe('string');
  expect(grace).toMatch(/^(30s|\$\{STOP_GRACE_PERIOD_S(:-30)?\}s)$/);
});

test('the check reads the probe label (control)', () => {
  const dest = mkdtempSync(join(tmpdir(), 'compose-ctl-'));
  try {
    cpSync(join(repo, 'compose'), dest, { recursive: true });
    const file = join(dest, 'worker.yml');
    const doc = parse(readFileSync(file, 'utf8'));
    const svc = doc.services.worker;
    if (Array.isArray(svc.labels)) {
      svc.labels = svc.labels.filter((l) => !String(l).startsWith('health.probe='));
    } else {
      delete svc.labels['health.probe'];
    }
    writeFileSync(file, stringify(doc));
    expect(label(svc)).toBeUndefined();
    const res = runCheck(dest);
    expect(res.status).not.toBe(0);
    expect(res.stdout + res.stderr).toContain('worker');
  } finally {
    rmSync(dest, { recursive: true, force: true });
  }
});
