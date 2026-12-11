import { test } from '@jest/globals';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { parse } from 'yaml';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

// Properties of the compose check that the existing spec does not pin. Each case is a stack that
// `docker compose` would run as written, and that breaks a rule of A1, A3 or A6.
// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = join(repoRoot, 'tools/submodules/compose-check.mjs');

const api = `services:
  api:
    image: x
    labels:
      health.probe: 'http://api:4000/healthz/live'
    healthcheck:
      test: ['CMD', 'true']
`;

// Writes a project the way the repository lays it out (root file plus compose/), and runs the check
// with its default directory from the project root, which is how check:product runs it.
function withProject(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'compose-coverage-'));
  try {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    const res = spawnSync(process.execPath, [script], { cwd: dir, encoding: 'utf8' });
    return fn({ ...res, text: `${res.stdout}${res.stderr}` });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('A1: a password literal inside a connection string of a non-credential variable fails', () => {
  const fragment = `services:
  api:
    image: x
    environment:
      DATABASE_URL: 'postgresql://app:hunter2-not-local@postgres:5432/db'
    labels:
      health.probe: 'http://api:4000/healthz/live'
    healthcheck:
      test: ['CMD', 'true']
`;
  withProject({
    'docker-compose.yml': 'include:\n  - compose/api.yml\n',
    'compose/api.yml': fragment,
  }, (res) => {
    assert.notEqual(res.status, 0, `a compose file holds a password literal and the check passed:\n${res.text}`);
    assert.match(res.text, /api\.yml/);
  });
});

test('A1: a password literal in the command of a service fails', () => {
  const fragment = `services:
  api:
    image: x
    command: ['postgres', '-c', 'password=hunter2-not-local']
    labels:
      health.probe: 'http://api:4000/healthz/live'
    healthcheck:
      test: ['CMD', 'true']
`;
  withProject({
    'docker-compose.yml': 'include:\n  - compose/api.yml\n',
    'compose/api.yml': fragment,
  }, (res) => {
    assert.notEqual(res.status, 0, `a compose file holds a password literal and the check passed:\n${res.text}`);
  });
});

test('A6: a fragment with the .yaml extension that the root file includes is checked like any other', () => {
  const unlabelled = `services:
  cache:
    image: x
`;
  withProject({
    'docker-compose.yml': 'include:\n  - compose/api.yml\n  - compose/cache.yaml\n',
    'compose/api.yml': api,
    'compose/cache.yaml': unlabelled,
  }, (res) => {
    assert.notEqual(res.status, 0, `an included fragment with an unlabelled service was not read:\n${res.text}`);
    assert.match(res.text, /cache/);
  });
});

test('A6: a service declared in the root file, not in a fragment, fails', () => {
  withProject({
    'docker-compose.yml': `include:
  - compose/api.yml
services:
  cache:
    image: x
`,
    'compose/api.yml': api,
  }, (res) => {
    assert.notEqual(res.status, 0, `the root file declares a service and the check passed:\n${res.text}`);
  });
});

test('parallel stands: no built image of the tree carries a fixed name that every checkout and project shares', () => {
  // A built service with a fixed `image:` name is retagged by every `docker compose -p <any> up --build`
  // of any checkout, so a second stand silently runs another checkout's build, and
  // `tools/footprint/measure.sh` (`down --rmi all`) deletes the images of every other stand.
  const fixed = [];
  for (const file of readdirSync(join(repoRoot, 'compose')).filter((f) => /\.ya?ml$/.test(f))) {
    const doc = parse(readFileSync(join(repoRoot, 'compose', file), 'utf8')) ?? {};
    for (const [name, service] of Object.entries(doc.services ?? {})) {
      if (service?.build && typeof service.image === 'string' && !service.image.includes('${')) {
        fixed.push(`${file}: ${name}: ${service.image}`);
      }
    }
  }
  assert.deepEqual(fixed, []);
});

test('A3 and Must not: a build that reads a submodule directory fails the check', () => {
  const fragment = `services:
  engine:
    build:
      context: ../vendor/pdf-engine
    labels:
      health.probe: 'http://engine:8000/health'
    healthcheck:
      test: ['CMD', 'true']
`;
  withProject({
    '.gitmodules': '[submodule "vendor/pdf-engine"]\n\tpath = vendor/pdf-engine\n\turl = https://example.com/engine.git\n',
    'docker-compose.yml': 'include:\n  - compose/api.yml\n  - compose/engine.yml\n',
    'compose/api.yml': api,
    'compose/engine.yml': fragment,
  }, (res) => {
    assert.notEqual(res.status, 0, `a build context inside a submodule passed, no preflight guards it:\n${res.text}`);
  });
});
