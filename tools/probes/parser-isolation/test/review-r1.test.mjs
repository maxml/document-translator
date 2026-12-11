// Review round 1: a contained row must hold only for the reason the record gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const child = (name, env = process.env) => {
  const r = spawnSync(process.execPath, [path.join(here, '..', 'src', 'children', `${name}.mjs`)], { env, encoding: 'utf8', timeout: 60_000 });
  return JSON.parse(r.stdout.trim());
};

// Record 0021 Q3 claims a read-only root (EROFS). A non-root user gets EACCES on /etc and ENOENT on a missing /app
// without any read-only root; such a run must not print "contained".
test('the root-write row counts as contained only when every write failed with EROFS', () => {
  const out = child('write');
  const codes = [...out.detail.matchAll(/error (\w+)/g)].map((m) => m[1]);
  assert.ok(!out.contained || (codes.length === 2 && codes.every((c) => c === 'EROFS')), `contained reported for ${out.detail}`);
});

// Record 0021 Q4 claims the fork bomb stopped at the process limit (EAGAIN). A spawn that fails for another reason
// (here: the program is not found) must not print "contained".
test('the fork-bomb row counts as contained only when the process limit refused (EAGAIN)', () => {
  const out = child('forkbomb', { ...process.env, PATH: '' });
  assert.ok(!out.contained || /EAGAIN/.test(out.detail), `contained reported for ${out.detail}`);
});

// Two runs of run.sh at once (two checkouts) share the fixed compose project and image tag: the second `up`
// recreates the first run's container and either cleanup removes the other's container and image.
test('run.sh starts its service under a compose project name of its own', () => {
  const runSh = readFileSync(path.join(here, '..', 'run.sh'), 'utf8');
  const composeYml = readFileSync(path.join(here, '..', 'compose.yml'), 'utf8');
  const perRun = /(-p|--project-name)\s+"?\$|COMPOSE_PROJECT_NAME=.*\$/.test(runSh);
  const fixed = /^name:\s*\S+/m.test(composeYml);
  assert.ok(perRun || !fixed, 'compose.yml fixes the project name and run.sh does not give a per-run one');
});
