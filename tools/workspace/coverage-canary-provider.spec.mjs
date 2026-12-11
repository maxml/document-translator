import { test, expect } from '@jest/globals';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A4 and its test plan: "For the canary: switch the coverage provider to v8; the canary's line is reported
// covered and the target goes red." This runs the canary's own jest invocation (the arguments of
// packages/testing/coverage-canary.mjs) once per provider and applies the canary's own verdict: green when
// `neverCalled` has count 0 and `called` a count above 0. The canary pins the provider only if the verdict
// differs between istanbul and v8.
// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const pkg = join(repoRoot, 'packages/testing');

function canaryVerdict(provider) {
  const out = mkdtempSync(join(tmpdir(), `canary-${provider}-`));
  try {
    const res = spawnSync(process.execPath, [
      '--experimental-vm-modules',
      './node_modules/jest/bin/jest.js',
      '--config', 'jest.config.js',
      // The jest CLI names the istanbul provider `babel`; the config file accepts `istanbul`.
      `--coverageProvider=${provider === 'istanbul' ? 'babel' : provider}`,
      '--runTestsByPath', 'src/canary/canary.test.ts',
      '--coverage',
      '--collectCoverageFrom=src/canary/uncalled.ts',
      '--coverageReporters=json',
      `--coverageDirectory=${out}`,
    ], { cwd: pkg, encoding: 'utf8' });
    if (res.status !== 0) throw new Error(`jest failed under ${provider}:\n${res.stdout}${res.stderr}`);
    const reportPath = join(out, 'coverage-final.json');
    if (!existsSync(reportPath)) throw new Error(`no coverage report under ${provider}`);
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    const key = Object.keys(report).find((k) => k.replace(/\\/g, '/').endsWith('src/canary/uncalled.ts'));
    if (!key) throw new Error(`canary file missing from the ${provider} report`);
    const { fnMap = {}, f = {} } = report[key];
    const id = (name) => Object.entries(fnMap).find(([, fn]) => fn && fn.name === name)?.[0];
    const never = f[id('neverCalled')];
    const called = f[id('called')];
    return { green: never === 0 && typeof called === 'number' && called > 0, never, called };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

test('under istanbul the canary is green', () => {
  expect(canaryVerdict('istanbul').green).toBe(true);
});

test('under v8 the canary goes red, so the canary pins the provider', () => {
  const v8 = canaryVerdict('v8');
  expect({ green: v8.green, never: v8.never, called: v8.called }).toEqual(expect.objectContaining({ green: false }));
});
