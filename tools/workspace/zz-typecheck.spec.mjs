import { test, expect } from '@jest/globals';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Temporary: runs the workspace typecheck target the way the workspace runs it and prints its summary. Removed in the next commit.
test('nx typecheck of the whole workspace exits 0', () => {
  const res = spawnSync(join(process.cwd(), 'node_modules/.bin/nx'), ['run-many', '-t', 'typecheck', '--skip-nx-cache', '--outputStyle=static'], {
    cwd: process.cwd(), encoding: 'utf8', maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, NX_DAEMON: 'false', TMPDIR: process.cwd(), NX_CACHE_DIRECTORY: join(process.cwd(), '.nx-cache-tmp'), NX_WORKSPACE_DATA_DIRECTORY: join(process.cwd(), '.nx-data-tmp') },
  });
  const text = `${res.stdout}\n${res.stderr}`;
  const keep = text.split('\n').filter((l) => /NX|error TS|✖|Successfully|failed|succeeded/.test(l));
  process.stderr.write(`TYPECHECK status=${res.status} signal=${res.signal} error=${res.error}\n${keep.slice(-40).join('\n')}\nHEAD\n${text.slice(0, 1500)}\n`);
  expect(res.status).toBe(0);
}, 600000);
