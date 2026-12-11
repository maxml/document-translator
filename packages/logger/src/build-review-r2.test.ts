import { spawnSync } from 'node:child_process';
import path from 'node:path';

// Reviewer test, lane j code review round 2 (head 6a7160c). The package's own build
// (`tsc -p tsconfig.json`, what `nx run logger:build` and therefore api:build and
// worker:build run first) must type-check. Since da52de9 (F3) it does not:
// src/redaction.ts `const [whole, backslash, name, sep] = m;` gives `name: string |
// undefined` under the base config, and `isSensitiveKey(name)` is TS2345. The jest
// suites stay green because they never run the package build.

describe('review r2: the logger package builds', () => {
  it('tsc -p tsconfig.json --noEmit exits 0', () => {
    const root = path.resolve(__dirname, '..');
    const tsc = path.resolve(root, '../../node_modules/.bin/tsc');
    const run = spawnSync(tsc, ['-p', 'tsconfig.json', '--noEmit'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(run.stdout + run.stderr).toBe('');
    expect(run.status).toBe(0);
  });
});
