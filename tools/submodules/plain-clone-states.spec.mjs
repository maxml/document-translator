import { test, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A2 and A3: after the run, "`docker compose ps --all --format json` shows no service outside `healthy` and
// the one-shot service exited with code 0". plain-clone.sh judges the rows with an inline node program that
// fails only a running service that is not healthy and an exited service with a non-zero code. This runs
// that program exactly as written in the script on rows docker can print.
// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = readFileSync(join(repoRoot, 'tools/submodules/plain-clone.sh'), 'utf8');

function judge(rows) {
  const open = script.indexOf("JS=$(cat <<'EOF'\n");
  expect(open).toBeGreaterThan(-1);
  const start = open + "JS=$(cat <<'EOF'\n".length;
  const end = script.indexOf('\nEOF\n', start);
  const program = script.slice(start, end);
  return spawnSync(process.execPath, ['-e', program], { input: rows.map((r) => JSON.stringify(r)).join('\n'), encoding: 'utf8' });
}

const healthy = (service) => ({ Service: service, State: 'running', Health: 'healthy', ExitCode: 0 });

test('the healthy stack passes', () => {
  expect(judge([healthy('api'), { Service: 'migrate', State: 'exited', Health: '', ExitCode: 0 }]).status).toBe(0);
});

test.each([
  ['restarting', { Service: 'worker', State: 'restarting', Health: '', ExitCode: 1 }],
  ['created and never started', { Service: 'worker', State: 'created', Health: '', ExitCode: 0 }],
  ['a long-running service that exited 0', { Service: 'api', State: 'exited', Health: '', ExitCode: 0 }],
])('a service that is %s fails the run', (_name, row) => {
  expect(judge([healthy('web'), row]).status).not.toBe(0);
});
