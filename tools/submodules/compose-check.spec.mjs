import { test } from '@jest/globals';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = join(repoRoot, 'tools/submodules/compose-check.mjs');

const api = (extra = '') => `services:
  api:
    image: x
    labels:
      health.probe: 'http://api:4000/healthz/live'
    healthcheck:
      test: ['CMD', 'true']
${extra}`;

function withFragments(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'compose-check-'));
  try {
    mkdirSync(join(dir, 'compose'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, 'compose', name), text);
    return fn(join(dir, 'compose'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function run(compose) {
  return spawnSync(process.execPath, [script, '--dir', compose], { encoding: 'utf8' });
}

test('the tree of this repository passes', () => {
  const res = spawnSync(process.execPath, [script, '--dir', join(repoRoot, 'compose')], { encoding: 'utf8' });
  assert.equal(res.status, 0, res.stdout + res.stderr);
});

test('a fragment with volumes and no service passes', () => {
  withFragments({ 'api.yml': api(), 'volumes.yml': 'volumes:\n  shared: {}\n' }, (dir) => {
    const res = run(dir);
    assert.equal(res.status, 0, res.stdout + res.stderr);
  });
});

test('an empty fragment passes', () => {
  withFragments({ 'api.yml': api(), 'later.yml': 'services: {}\n' }, (dir) => {
    assert.equal(run(dir).status, 0);
  });
});

test('a service with no health.probe label fails and is named', () => {
  const bad = `services:
  worker:
    image: x
    healthcheck:
      test: ['CMD', 'true']
`;
  withFragments({ 'api.yml': api(), 'worker.yml': bad }, (dir) => {
    const res = run(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stdout + res.stderr, /worker/);
    assert.match(res.stdout + res.stderr, /worker\.yml/);
  });
});

test('a service with no healthcheck fails and is named', () => {
  const bad = `services:
  worker:
    image: x
    labels:
      health.probe: 'http://worker:4100/healthz/live'
`;
  withFragments({ 'api.yml': api(), 'worker.yml': bad }, (dir) => {
    const res = run(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stdout + res.stderr, /worker/);
  });
});

test('the value tcp:5432 is in no form and fails', () => {
  const bad = `services:
  db:
    image: x
    labels:
      health.probe: 'tcp:5432'
    healthcheck:
      test: ['CMD', 'true']
`;
  withFragments({ 'api.yml': api(), 'db.yml': bad }, (dir) => {
    const res = run(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stdout + res.stderr, /tcp:5432/);
  });
});

test('check:<name> and an http address are accepted', () => {
  const good = `services:
  db:
    image: x
    labels:
      health.probe: 'check:db'
    healthcheck:
      test: ['CMD', 'true']
  web:
    image: x
    labels:
      health.probe: 'http://web:3000/health'
    healthcheck:
      test: ['CMD', 'true']
`;
  withFragments({ 'api.yml': api(), 'more.yml': good }, (dir) => {
    assert.equal(run(dir).status, 0);
  });
});

const oneShot = `services:
  migrate:
    image: x
    labels:
      health.probe: one-shot
    healthcheck:
      test: ['CMD', 'true']
`;

test('a one-shot service the api does not wait for fails', () => {
  withFragments({ 'api.yml': api(), 'migrate.yml': oneShot }, (dir) => {
    const res = run(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stdout + res.stderr, /migrate/);
  });
});

test('a one-shot service the api waits for with another condition fails', () => {
  const waiting = api('    depends_on:\n      migrate:\n        condition: service_started\n');
  withFragments({ 'api.yml': waiting, 'migrate.yml': oneShot }, (dir) => {
    assert.notEqual(run(dir).status, 0);
  });
});

test('a one-shot service the api waits for until it completed successfully passes', () => {
  const waiting = api('    depends_on:\n      migrate:\n        condition: service_completed_successfully\n');
  withFragments({ 'api.yml': waiting, 'migrate.yml': oneShot }, (dir) => {
    const res = run(dir);
    assert.equal(res.status, 0, res.stdout + res.stderr);
  });
});

test('a password literal fails and the fragment is named', () => {
  const bad = api('    environment:\n      DB_PASSWORD: hunter2\n');
  withFragments({ 'api.yml': bad }, (dir) => {
    const res = run(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stdout + res.stderr, /api\.yml/);
  });
});

test('a password literal in the list form of environment fails', () => {
  const bad = api('    environment:\n      - POSTGRES_PASSWORD=hunter2\n');
  withFragments({ 'api.yml': bad }, (dir) => {
    assert.notEqual(run(dir).status, 0);
  });
});

test('a default for a credential variable fails', () => {
  const bad = api('    environment:\n      DATABASE_URL: "postgres://app:${APP_DB_PASSWORD:-secret}@db/app"\n');
  withFragments({ 'api.yml': bad }, (dir) => {
    const res = run(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stdout + res.stderr, /APP_DB_PASSWORD/);
  });
});

test('a credential variable passed through without a default passes', () => {
  const ok = api('    environment:\n      DB_PASSWORD: ${APP_DB_PASSWORD}\n');
  withFragments({ 'api.yml': ok }, (dir) => {
    const res = run(dir);
    assert.equal(res.status, 0, res.stdout + res.stderr);
  });
});

test('a default for a port variable is allowed', () => {
  const ok = api("    ports:\n      - '${API_PORT:-4000}:4000'\n");
  withFragments({ 'api.yml': ok }, (dir) => {
    assert.equal(run(dir).status, 0);
  });
});

// A file of the checkout mounted into a container keeps the modes of the clone: under a umask of 077 a service that
// does not run as the owner of the clone cannot read it, and the stack does not start.
test('a bind mount of a checkout path in short syntax fails and names the source', () => {
  for (const source of ['../services/pdf-engine/supervisor', './postgres/init-roles.sh', '/srv/x', '~/x']) {
    const bad = api(`    volumes:\n      - ${source}:/mounted:ro\n`);
    withFragments({ 'api.yml': bad }, (dir) => {
      const res = run(dir);
      assert.notEqual(res.status, 0, source);
      assert.match(res.stdout, new RegExp(`api\\.yml: api: bind mount of ${source.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`));
    });
  }
});

test('a bind mount in long syntax fails', () => {
  const bad = api('    volumes:\n      - type: bind\n        source: ../services\n        target: /services\n');
  withFragments({ 'api.yml': bad }, (dir) => {
    const res = run(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stdout, /api: bind mount of \.\.\/services/);
  });
});

test('named volumes, in short and long syntax, pass', () => {
  const ok = api('    volumes:\n      - data:/data\n      - type: volume\n        source: cache\n        target: /cache\n');
  withFragments({ 'api.yml': ok, 'volumes.yml': 'volumes:\n  data: {}\n  cache: {}\n' }, (dir) => {
    const res = run(dir);
    assert.equal(res.status, 0, res.stdout + res.stderr);
  });
});

test('a bind mount in an override file fails and names the file', () => {
  withFragments({ 'api.yml': api() }, (dir) => {
    mkdirSync(join(dir, 'overrides'));
    writeFileSync(join(dir, 'overrides', 'stand-in.yml'), 'services:\n  stand-in:\n    volumes:\n      - ./services/x:/x\n');
    const res = run(dir);
    assert.notEqual(res.status, 0);
    assert.match(res.stdout, /overrides\/stand-in\.yml: stand-in: bind mount of \.\/services\/x/);
  });
});
