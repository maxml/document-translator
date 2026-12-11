import { describe, it, expect, beforeAll, afterAll } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'services', 'translate-engine');
const LOCK = join(SRC, 'models.lock');
const ENV_KEYS = ['PATH', 'HOME', 'DOCKER_HOST', 'DOCKER_CONFIG', 'XDG_RUNTIME_DIR', 'TMPDIR'];
const HEX64 = /\b[0-9a-fA-F]{64}\b/;
const TEST_TIMEOUT = 1_800_000;

// The runner's HOME can be read-only and docker writes its client config there: use a directory of our own.
const DOCKER_CONFIG = mkdtempSync(join(tmpdir(), 'dt028-docker-config-'));
afterAll(() => rmSync(DOCKER_CONFIG, { recursive: true, force: true }));

function explicitEnv() {
  const env = {};
  for (const key of ENV_KEYS) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  env.DOCKER_CONFIG = DOCKER_CONFIG;
  return env;
}

function docker(args, options = {}) {
  return spawnSync('docker', args, {
    encoding: 'utf8',
    cwd: ROOT,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 1_500_000,
    env: explicitEnv(),
    ...options,
  });
}

function copyContext() {
  const tmp = mkdtempSync(join(tmpdir(), 'dt028-build-'));
  const ctx = join(tmp, 'ctx');
  try {
    cpSync(SRC, ctx, { recursive: true });
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
  return { tmp, ctx };
}

function buildCopy(mutate) {
  const { tmp, ctx } = copyContext();
  const tag = `translate-engine-checksum-test:${randomBytes(4).toString('hex')}`;
  try {
    if (mutate) {
      const file = join(ctx, 'models.lock');
      const original = readFileSync(file, 'utf8');
      const changed = mutate(original);
      expect(changed).not.toBe(original);
      writeFileSync(file, changed);
    }
    const result = docker(['build', '-t', tag, ctx]);
    const output = `${result.stdout || ''}${result.stderr || ''}`.toLowerCase();
    return { status: result.status, output };
  } finally {
    docker(['rmi', tag]);
    rmSync(tmp, { recursive: true, force: true });
  }
}

describe('a model whose checksum differs from the recorded one fails the build', () => {
  let lockBefore;
  beforeAll(() => {
    lockBefore = readFileSync(LOCK);
  });

  it('control: the unmodified copy builds', () => {
    expect(buildCopy(null).status).toBe(0);
  }, TEST_TIMEOUT);

  it('mutant: one flipped hex character in the first digest fails the check', () => {
    const flip = (text) => text.replace(HEX64, (d) => (d[0] === '0' ? '1' : '0') + d.slice(1));
    const { status, output } = buildCopy(flip);
    expect(status).toBeGreaterThan(0);
    expect(output).toMatch(/checksum|sha256|mismatch|failed/);
    expect(output).not.toContain('no such file');
  }, TEST_TIMEOUT);

  it('second mutant: all digests replaced by zeros fails the build', () => {
    const zero = (text) => text.replace(new RegExp(HEX64.source, 'g'), '0'.repeat(64));
    expect(buildCopy(zero).status).toBeGreaterThan(0);
  }, TEST_TIMEOUT);

  it('builds use copies only: the original files stay untouched', () => {
    expect(readFileSync(LOCK).equals(lockBefore)).toBe(true);
    const git = spawnSync('git', ['status', '--porcelain', 'services/translate-engine'], {
      encoding: 'utf8',
      cwd: ROOT,
      env: explicitEnv(),
    });
    expect(git.stdout).not.toMatch(/^(M.|.M) /m);
  });
});
