// Review round 1 of the volume probe: the run may exit 0 and claim a clean-up only when what it
// created is really gone. A docker shim on PATH delegates every call to the real docker and refuses
// one removal; the shim records what the run created, so the spec removes leftovers by that record.
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN_SH = path.join(HERE, 'run.sh');
const REAL_DOCKER = execFileSync('sh', ['-c', 'command -v docker'], { encoding: 'utf8' }).trim();

const SHIM = `#!/usr/bin/env bash
if [ "$1" = rm ] && [ "$2" = -f ] && [ "$REFUSE" = container ]; then
  printf '%s\\n' "$3" >> "$SHIM_DIR/refused"; exit 1
fi
if [ "$1" = volume ] && [ "$2" = rm ] && [ "$REFUSE" = volume ]; then
  printf '%s\\n' "$3" >> "$SHIM_DIR/refused"; exit 1
fi
if [ "$1" = volume ] && [ "$2" = create ]; then printf '%s\\n' "$3" >> "$SHIM_DIR/volumes"; fi
if [ "$1" = run ] && [ "$2" = -d ]; then
  out=$("$REAL_DOCKER" "$@"); st=$?
  printf '%s\\n' "$out" >> "$SHIM_DIR/containers"; printf '%s\\n' "$out"; exit $st
fi
exec "$REAL_DOCKER" "$@"
`;

const dirs = [];

function lines(file) {
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
}

function exists(kind, ref) {
  const args = kind === 'container' ? ['inspect', ref] : ['volume', 'inspect', ref];
  return spawnSync(REAL_DOCKER, args, { stdio: 'ignore' }).status === 0;
}

function runWithRefusal(refuse) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'volume-review-'));
  dirs.push(dir);
  writeFileSync(path.join(dir, 'docker'), SHIM);
  chmodSync(path.join(dir, 'docker'), 0o755);
  const result = spawnSync('bash', [RUN_SH], {
    encoding: 'utf8',
    timeout: 280000,
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, SHIM_DIR: dir, REAL_DOCKER, REFUSE: refuse },
  });
  const containers = lines(path.join(dir, 'containers'));
  const volumes = lines(path.join(dir, 'volumes'));
  const left = {
    containers: containers.filter((id) => exists('container', id)),
    volumes: volumes.filter((name) => exists('volume', name)),
  };
  return { result, dir, containers, volumes, left };
}

after(() => {
  for (const dir of dirs) {
    for (const id of lines(path.join(dir, 'containers'))) {
      spawnSync(REAL_DOCKER, ['rm', '-f', id], { stdio: 'ignore' });
    }
    for (const name of lines(path.join(dir, 'volumes'))) {
      spawnSync(REAL_DOCKER, ['volume', 'rm', name], { stdio: 'ignore' });
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('volume probe clean-up is reported truthfully', { timeout: 600000 }, () => {
  it('a refused container removal is neither claimed as done nor ends in exit 0', () => {
    const { result, containers, left } = runWithRefusal('container');
    assert.equal(containers.length, 1, `shim saw ${containers.length} detached containers; stderr: ${result.stderr}`);
    assert.deepEqual(left.containers, containers, 'the refusal must leave the container in place for this case');
    assert.equal(
      result.stdout.split('\n').includes('container: removed by recorded id'),
      false,
      'the run claims the container was removed while it still exists',
    );
    assert.notEqual(result.status, 0, 'the run exits 0 while its container is left behind');
  });

  it('a refused volume removal does not end in exit 0', () => {
    const { result, volumes, left } = runWithRefusal('volume');
    assert.equal(volumes.length, 1, `shim saw ${volumes.length} created volumes; stderr: ${result.stderr}`);
    assert.deepEqual(left.volumes, volumes, 'the refusal must leave the volume in place for this case');
    assert.notEqual(result.status, 0, 'the run exits 0 while its volume is left behind');
  });
});
