import { test } from '@jest/globals';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Temporary probe: prints the coverage report of the canary under both providers.
test('probe', () => {
  for (const p of ['babel', 'v8']) {
    const out = mkdtempSync(join(tmpdir(), `cc-${p}-`));
    const res = spawnSync(process.execPath, [
      '--experimental-vm-modules', './node_modules/jest/bin/jest.js', '--config', 'jest.config.js',
      `--coverageProvider=${p}`, '--runTestsByPath', 'src/canary/canary.test.ts', '--coverage',
      '--collectCoverageFrom=src/canary/uncalled.ts', '--coverageReporters=json', `--coverageDirectory=${out}`,
    ], { cwd: join(process.cwd(), 'packages/testing'), encoding: 'utf8' });
    process.stderr.write(`PROBE ${p} status=${res.status}\n`);
    try { process.stderr.write(`${readFileSync(join(out, 'coverage-final.json'), 'utf8')}\n`); } catch (e) { process.stderr.write(`none ${res.stderr.slice(-300)}\n`); }
  }
});
