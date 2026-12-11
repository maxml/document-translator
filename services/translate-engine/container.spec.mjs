import { describe, it, expect, beforeAll } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync } from 'node:fs';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';

const ROOT = process.cwd();
const DOCKER_CONFIG = mkdtempSync(join(tmpdir(), 'dt028-docker-config-'));
const ENGINE_DIR = 'services/translate-engine';
const DOCKERFILE = `${ENGINE_DIR}/Dockerfile`;
const COMPOSE = 'compose/translate-engine.yml';
const ADR = 'docs/adr/0016-translation-engine.md';
const DIGEST_RE = /libretranslate\/libretranslate@(sha256:[0-9a-f]{64})/g;
const HOST_RE = /https?:\/\/(\[[^\]]*\]|[^\/:\s'"\\]+)/g;
const HTTP_RE = /http:\/\/(\[[^\]]*\]|[^\/:\s'"\\]+)/g;
const CONFORMANCE =
  'packages/engine/src/adapter.int.spec.ts::a translation returns the engine version, and the ' +
  'same digest, models and input gave the same output in this run';

const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const digests = (text) => [...text.matchAll(DIGEST_RE)].map((m) => m[1]);
const copyTree = (from, to) => cpSync(from, to, { recursive: true });
function adrDigests(text) {
  const direct = digests(text);
  if (direct.length > 0) return direct;
  const m = /image pinned by digest[\s\S]*?(sha256:[0-9a-f]{64})/i.exec(text);
  return m ? [m[1]] : [];
}
function run(command, args = [], options = {}) {
  return spawnSync(command, args, {
    encoding: 'utf8',
    cwd: ROOT,
    timeout: 10 * 60 * 1000,
    ...options,
    // A docker call inside a script must not write to the runner's read-only HOME.
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', DOCKER_CONFIG },
  });
}
function tempTree() {
  const tmp = mkdtempSync(join(tmpdir(), 'dt028-'));
  copyTree(join(ROOT, ENGINE_DIR), join(tmp, ENGINE_DIR));
  copyTree(join(ROOT, COMPOSE), join(tmp, COMPOSE));
  return tmp;
}
function withTree(body) {
  const tmp = tempTree();
  try {
    return body(tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
function edit(file, pattern, replacement) {
  const before = readFileSync(file, 'utf8');
  expect(before).toMatch(pattern);
  writeFileSync(file, before.replace(pattern, replacement));
}
function expectExit(result, ok) {
  expect(result.error).toBeUndefined();
  expect(typeof result.status).toBe('number');
  expect(result.status === 0).toBe(ok);
}
function labelValue(labels, key) {
  const map = Array.isArray(labels)
    ? Object.fromEntries(labels.map((l) => String(l).split(/=(.*)/s).slice(0, 2)))
    : (labels ?? {});
  return map[key] === undefined ? undefined : String(map[key]);
}
// --dir is the directory that holds the compose fragments, so the copy's compose/ directory is passed.
function composeCheck(tmp) {
  return run(process.execPath, ['tools/submodules/compose-check.mjs', '--dir', join(tmp, 'compose')]);
}

describe('the engine container is pinned and checked', () => {
  let compose;
  beforeAll(() => {
    compose = parse(read(COMPOSE));
  });
  const engineService = () => compose?.services?.['translate-engine'];

  it('pins the base image by digest in both files, matching the decision record', () => {
    const texts = [read(DOCKERFILE), read(COMPOSE)];
    for (const text of texts) {
      expect(digests(text).length).toBeGreaterThanOrEqual(1);
      expect(text).not.toMatch(/libretranslate\/libretranslate:[\w.-]+/);
      expect(text).not.toContain(':latest');
    }
    const found = new Set(texts.flatMap((text) => digests(text)));
    expect(found.size).toBe(1);
    const recorded = adrDigests(read(ADR));
    expect(recorded.length).toBeGreaterThan(0);
    expect([...found][0]).toBe(recorded[0]);
  });

  it('downloads no models at start and publishes ports on loopback only', () => {
    for (const text of [read(DOCKERFILE), read(COMPOSE)]) {
      expect(text).not.toMatch(/LT_UPDATE_MODELS\s*[=:]\s*['"]?(true|1|yes|on)/i);
    }
    const service = engineService();
    expect(service).toBeDefined();
    for (const port of service.ports ?? []) {
      if (typeof port === 'string') expect(port.startsWith('127.0.0.1:')).toBe(true);
      else expect(port.host_ip).toBe('127.0.0.1');
    }
  });

  it('locks the model files by digest and the Dockerfile refers to the lock', () => {
    const lock = read(`${ENGINE_DIR}/models.lock`);
    const hashes = new Set(lock.match(/\b[0-9a-f]{64}\b/g) ?? []);
    expect(hashes.size).toBeGreaterThanOrEqual(2);
    expect(read(DOCKERFILE)).toContain('models.lock');
  });

  it('declares a local health check and a probe label for the engine service', () => {
    const service = engineService();
    expect(service).toBeDefined();
    const check = service.healthcheck?.test;
    expect(check).toBeDefined();
    expect(Array.isArray(check) ? check[0] : check).not.toBe('NONE');
    const json = JSON.stringify(check);
    const hosts = [...json.matchAll(HOST_RE)].map((m) => m[1]);
    if (hosts.length === 0) expect(json).toContain('/health');
    for (const host of hosts) expect(['localhost', '127.0.0.1', '[::1]']).toContain(host);
    const probe = labelValue(service.labels, 'health.probe');
    expect(probe).toBeDefined();
    expect(probe).toMatch(/^http:\/\/translate-engine:\d+\/health$/);
    const text = JSON.stringify([service.build?.args, service.image, service.environment]);
    for (const m of text.matchAll(HTTP_RE)) {
      expect(['translate-engine', 'localhost', '127.0.0.1']).toContain(m[1]);
    }
  });

  it('passes compose-check on the repository and fails once health.probe is removed', () => {
    expectExit(run(process.execPath, ['tools/submodules/compose-check.mjs']), true);
    withTree((tmp) => {
      // The control must have looked at the engine fragment: the checker prints how many services it read,
      // and a run over a directory without fragments would also exit 0.
      const control = composeCheck(tmp);
      expectExit(control, true);
      expect(control.stdout).toMatch(/\(1 services? in 1 fragments?\)/);
      const file = join(tmp, COMPOSE);
      const before = readFileSync(file, 'utf8');
      expect(before).toContain('health.probe');
      const kept = before.split('\n').filter((l) => !l.includes('health.probe'));
      writeFileSync(file, kept.join('\n'));
      const mutant = composeCheck(tmp);
      expectExit(mutant, false);
      expect(mutant.stdout).toContain('translate-engine');
    });
  });

  it('registers the translation-engine boundary contract', () => {
    expectExit(run(process.execPath, ['tools/docs/contracts.mjs', '--check']), true);
    const lines = read('docs/contracts/translation-engine.md').split(/\r?\n/);
    const field = (name) => lines.find((l) => l.startsWith(`- ${name}:`));
    const line = field('Conformance test') ?? '';
    const value = line.slice(line.indexOf(':') + 1).replace(/^[`\s]+|[`\s]+$/g, '');
    expect(value).toBe(CONFORMANCE);
    expect(field('Ticket') ?? '').toContain('DT-028');
    const names = ['CONTRACTS.md', 'docs/CONTRACTS.md', 'docs/contracts/CONTRACTS.md'];
    const generated = read(names.find((n) => existsSync(join(ROOT, n))) ?? names[0]);
    expect(generated).toContain('translation-engine');
    expect(generated).not.toContain('No contract has landed yet');
  });

  it('lists the recorded fixtures in the sample paths of the ticket', () => {
    const data = JSON.parse(read('docs/sample-paths/DT-028.json'));
    expect(data.ticket).toBe('DT-028');
    expect(data.paths).toContain('packages/engine/src/fixtures/');
    expect(existsSync(join(ROOT, 'packages/engine/src/fixtures/answers.json'))).toBe(true);
    expect(existsSync(join(ROOT, 'packages/engine/src/fixtures/record.mjs'))).toBe(true);
  });

  describe('verify.sh', () => {
    const verify = (tmp) => run('bash', [join(tmp, ENGINE_DIR, 'verify.sh')], { cwd: tmpdir() });
    const PINNED = /libretranslate\/libretranslate@sha256:[0-9a-f]{64}/;
    const TAGGED = 'libretranslate/libretranslate:1.10.0';
    const flip = (h) => (h[0] === 'a' ? 'b' : 'a') + h.slice(1);
    const mutated = (mutate) =>
      withTree((tmp) => {
        mutate(tmp);
        expectExit(verify(tmp), false);
      });
    it('accepts the unmodified tree', () => withTree((tmp) => expectExit(verify(tmp), true)));
    it('rejects a changed models.lock digest', () =>
      mutated((tmp) => edit(join(tmp, ENGINE_DIR, 'models.lock'), /\b[0-9a-f]{64}\b/, flip)));
    it('rejects a tag in the Dockerfile', () =>
      mutated((tmp) => edit(join(tmp, DOCKERFILE), PINNED, TAGGED)));
    it('rejects a tag in the compose file', () =>
      mutated((tmp) => edit(join(tmp, COMPOSE), PINNED, TAGGED)));
    it('rejects a Dockerfile digest that differs from the compose digest', () => {
      const last = /(libretranslate\/libretranslate@sha256:[0-9a-f]{63})([0-9a-f])/;
      const bump = (_m, head, c) => head + (c === '0' ? '1' : '0');
      mutated((tmp) => edit(join(tmp, DOCKERFILE), last, bump));
    });
  });
});
