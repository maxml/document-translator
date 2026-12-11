import { test } from '@jest/globals';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Temporary: runs the package suites with the node flag their test scripts set, which testbay does not
// pass to a jest command, and prints the summary lines. Removed in the next commit.
for (const pkg of ['packages/logger', 'packages/config', 'packages/testing', 'packages/telemetry', 'apps/api']) {
  test(`run ${pkg}`, () => {
    const res = spawnSync(process.execPath, [
      '--experimental-vm-modules', join(process.cwd(), 'node_modules/jest/bin/jest.js'), '--passWithNoTests',
    ], { cwd: join(process.cwd(), pkg), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    const text = `${res.stdout}\n${res.stderr}`;
    const keep = text.split('\n').filter((l) => /^(PASS|FAIL)|^Tests:|^Test Suites:|●.*›/.test(l));
    process.stderr.write(`RUN ${pkg} status=${res.status}\n${[...new Set(keep)].join('\n')}\n`);
  }, 900000);
}
