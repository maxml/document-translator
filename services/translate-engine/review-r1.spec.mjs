// Hostile review, round 1: each describe block is one finding and is red on 67ef815.
import { describe, it, expect } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

const ROOT = process.cwd();
const ENGINE_DIR = 'services/translate-engine';
const COMPOSE = 'compose/translate-engine.yml';

function withTree(body) {
  const tmp = mkdtempSync(join(tmpdir(), 'dt028-rev-'));
  try {
    cpSync(join(ROOT, ENGINE_DIR), join(tmp, ENGINE_DIR), { recursive: true });
    cpSync(join(ROOT, COMPOSE), join(tmp, COMPOSE));
    return body(tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

describe('R1-6 verify.sh checks the image the Dockerfile builds from, not only the text it contains', () => {
  it('fails when FROM names an image other than the pinned reference, the pinned ARG left in place', () => {
    withTree((tmp) => {
      const control = spawnSync('bash', [join(tmp, ENGINE_DIR, 'verify.sh')], { encoding: 'utf8' });
      expect(control.status).toBe(0);
      const file = join(tmp, ENGINE_DIR, 'Dockerfile');
      const before = readFileSync(file, 'utf8');
      expect(before).toMatch(/^FROM \$\{BASE_IMAGE\}$/m);
      writeFileSync(file, before.replace(/^FROM \$\{BASE_IMAGE\}$/m, 'FROM engine-mirror.example/translate:v1.10.0'));
      const mutant = spawnSync('bash', [join(tmp, ENGINE_DIR, 'verify.sh')], { encoding: 'utf8' });
      expect(mutant.status).not.toBe(0);
    });
  });
});

describe('R1-7 the engine container of the stack has no route out at run time', () => {
  it('attaches translate-engine only to networks the fragment declares internal', () => {
    const doc = parse(readFileSync(join(ROOT, COMPOSE), 'utf8'));
    const service = doc.services['translate-engine'];
    expect(service.network_mode).not.toBe('host');
    const attached = Array.isArray(service.networks) ? service.networks : Object.keys(service.networks ?? {});
    // No networks key means the project default network, which has a route out.
    expect(attached.length).toBeGreaterThan(0);
    for (const name of attached) {
      expect(doc.networks?.[name]?.internal).toBe(true);
    }
  });
});
