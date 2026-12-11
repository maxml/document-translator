import { test, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

// A7: the record holds "the disk taken by images and volumes". measure.sh sums the volumes with a node
// program fed by `docker system df -v --format '{{json .}}'`. That command prints ONE JSON object with
// the arrays Images, Containers, Volumes and BuildCache (shape taken from Docker 29 on 2026-12-11), not one
// row per volume, so the program must find the project's volume inside `Volumes`.
// This runs the program exactly as it is written in measure.sh on output of that shape.
// The specs run from the repository root (see tools/jest.config.cjs).
const repoRoot = process.cwd();
const script = readFileSync(join(repoRoot, 'tools/footprint/measure.sh'), 'utf8');

function volumeProgram() {
  const start = script.indexOf('volume_bytes="$(docker system df -v');
  expect(start).toBeGreaterThan(-1);
  const open = script.indexOf("node -e '", start) + "node -e '".length;
  const close = script.indexOf("\n')\"", open);
  expect(close).toBeGreaterThan(open);
  return script.slice(open, close);
}

const dfOutput = JSON.stringify({
  Images: [{ Repository: 'postgres', Size: '468MB' }],
  Containers: [],
  Volumes: [
    {
      Driver: 'local',
      Labels: 'com.docker.compose.project=dt-footprint,com.docker.compose.volume=postgres_data',
      Links: '1',
      Name: 'dt-footprint_postgres_data',
      Size: '48.37MB',
    },
    { Driver: 'local', Name: 'another-project_data', Size: '2GB' },
  ],
  BuildCache: [],
});

test('the volume of the project is counted from the output docker prints', () => {
  const res = spawnSync(process.execPath, ['-e', volumeProgram()], {
    input: dfOutput,
    encoding: 'utf8',
    env: { ...process.env, PROJECT_PREFIX: 'dt-footprint_' },
  });
  expect(res.status).toBe(0);
  expect(Number(res.stdout.trim())).toBe(48370000);
});
