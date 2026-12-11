import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';

const repoRoot = path.resolve(__dirname, '../../..');

type Obj = Record<string, any>;

function load(file: string): Obj {
  return parse(readFileSync(path.join(repoRoot, 'compose', file), 'utf8')) as Obj;
}

function joined(value: unknown): string {
  return Array.isArray(value) ? value.join(' ') : String(value ?? '');
}

function labelsOf(service: Obj): Record<string, string> {
  const raw = service.labels ?? {};
  const out: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const text = String(item);
      const at = text.indexOf('=');
      out[at < 0 ? text : text.slice(0, at)] = at < 0 ? '' : text.slice(at + 1);
    }
  } else {
    for (const [key, value] of Object.entries(raw)) out[key] = String(value);
  }
  return out;
}

describe('migrate compose fragment', () => {
  const migrate = (): Obj => load('migrate.yml').services.migrate;

  it('the migrate service is no longer the placeholder', () => {
    const service = migrate();
    expect(service).toBeDefined();
    expect(joined(service.command).trim()).not.toBe('true');
    expect(joined(service.healthcheck?.test).trim()).not.toBe('CMD true');
    const pgImage = load('postgres.yml').services.postgres.image;
    if (service.image !== undefined && service.image === pgImage) {
      expect(`${joined(service.command)} ${joined(service.entrypoint)}`).toMatch(/migrate/);
    }
  });

  it('the fragment keeps the one-shot contract', () => {
    const service = migrate();
    expect(labelsOf(service)['health.probe']).toBe('one-shot');
    expect(service.restart).toBe('no');
    expect(service.healthcheck).toEqual(expect.objectContaining({ test: expect.anything() }));
    expect(service.depends_on?.postgres?.condition).toBe('service_healthy');
  });

  it('compose-check still passes', () => {
    const result = spawnSync(process.execPath, ['tools/submodules/compose-check.mjs'], {
      cwd: repoRoot,
      encoding: 'utf8',
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
  });

  it('the API and the worker still wait for the migrator', () => {
    for (const file of ['api.yml', 'worker.yml']) {
      const services: Obj = load(file).services ?? {};
      const waits = Object.values(services).some(
        (svc) => svc?.depends_on?.migrate?.condition === 'service_completed_successfully',
      );
      expect(`${file}: ${waits}`).toBe(`${file}: true`);
    }
  });
});
