// Coverage canary: proves that the Jest coverage report distinguishes
// a function that is never called from one that is called.
// Run from packages/testing as: node coverage-canary.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const cwd = process.cwd();
const coverageDir = resolve(cwd, 'coverage/canary');
const reportPath = resolve(coverageDir, 'coverage-final.json');

// Remove any stale report so that an old file is never read.
rmSync(coverageDir, { recursive: true, force: true });

const jestArgs = [
  '--experimental-vm-modules',
  './node_modules/jest/bin/jest.js',
  '--config',
  'jest.config.js',
  '--runTestsByPath',
  'src/canary/canary.test.ts',
  '--coverage',
  '--collectCoverageFrom=src/canary/uncalled.ts',
  '--coverageReporters=json',
  '--coverageDirectory=coverage/canary',
  '--passWithNoTests=false',
];

// Step 1: run the canary test with coverage enabled.
const result = spawnSync(process.execPath, jestArgs, { stdio: 'inherit', cwd });
if (result.error || result.status !== 0) {
  console.error('coverage-canary: the canary test failed');
  process.exit(1);
}

// Step 2: read the JSON report and locate the canary file entry.
let report = {};
if (existsSync(reportPath)) {
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch {
    report = {};
  }
}

const key = Object.keys(report).find((k) =>
  k.replace(/\\/g, '/').endsWith('src/canary/uncalled.ts'),
);
if (key === undefined) {
  console.error('coverage-canary: the canary file is missing from the report');
  process.exit(1);
}
const entry = report[key];

// Step 3: find function ids by name.
const fnMap = entry.fnMap ?? {};
const counts = entry.f ?? {};
const findId = (name) => {
  const found = Object.entries(fnMap).find(([, fn]) => fn && fn.name === name);
  return found ? found[0] : undefined;
};

const neverCalledId = findId('neverCalled');
const calledId = findId('called');
if (neverCalledId === undefined) {
  console.error('coverage-canary: neverCalled is not in the report');
  process.exit(1);
}

// Step 4: evaluate the call counts.
const neverCalledCount = counts[neverCalledId];
const calledCount = calledId === undefined ? undefined : counts[calledId];

if (neverCalledCount === 0 && typeof calledCount === 'number' && calledCount > 0) {
  console.log('coverage-canary: ok, neverCalled is reported uncovered');
  process.exit(0);
}

let provider = 'unknown';
try {
  const text = readFileSync(resolve(cwd, 'jest.config.js'), 'utf8');
  const match = text.match(/coverageProvider\s*:\s*['"`]([^'"`]+)['"`]/);
  if (match) provider = match[1];
} catch {
  // Keep "unknown" when the config cannot be read.
}

console.error(
  `coverage-canary: FAILED, neverCalled is reported covered or called is reported uncovered (provider: ${provider})`,
);
process.exit(1);
