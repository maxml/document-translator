import { test, expect } from '@jest/globals';
import { join, delimiter } from 'node:path';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Temporary: nx cannot run under testbay (its native addon is unpacked under /tmp, outside the snapshot), so this
// runs what the nx targets run: the build script of every library the typecheck target depends on (dependsOn
// ^build), then the typecheck script of every project, each from its own directory. Removed in the next commit.
const root = process.cwd();
const builds = ['packages/shared-types', 'packages/logger', 'packages/telemetry', 'packages/config', 'packages/db', 'packages/auth'];
const checks = ['apps/api', 'apps/worker', 'packages/auth', 'packages/config', 'packages/db', 'packages/logger', 'packages/shared-types', 'packages/telemetry', 'packages/testing'];

function run(dir, script) {
  const cwd = join(root, dir);
  const command = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')).scripts[script];
  const env = { ...process.env, PATH: [join(cwd, 'node_modules/.bin'), join(root, 'node_modules/.bin'), process.env.PATH].join(delimiter) };
  const res = spawnSync('sh', ['-c', command], { cwd, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const text = `${res.stdout}\n${res.stderr}`;
  const errors = text.split('\n').filter((l) => /error TS/.test(l)).slice(0, 20);
  process.stderr.write(`${script} ${dir} status=${res.status}\n${errors.join('\n')}\n`);
  return res.status;
}

test('the build of the libraries and the typecheck of every project exit 0', () => {
  const failed = [];
  for (const dir of builds) if (run(dir, 'build') !== 0) failed.push(`build ${dir}`);
  for (const dir of checks) if (run(dir, 'typecheck') !== 0) failed.push(`typecheck ${dir}`);
  expect(failed).toEqual([]);
}, 900000);
