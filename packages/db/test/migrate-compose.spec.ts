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
    if (service.image !== undefined && pgImage !== undefined && service.image === pgImage) {
      expect(`${joined(service.command)} ${joined(service.entrypoint)}`).toMatch(/migrate/);
    }
  });

  // While the image runs its init scripts, a temporary server listens on the unix socket only. A health check over the
  // socket reports healthy then, migrate starts, and its network connection is refused (exit 1). Only a check over TCP
  // is true when the services that connect over the network can connect.
  it('the database is healthy only when it accepts network connections', () => {
    const check = joined(load('postgres.yml').services.postgres.healthcheck?.test);
    expect(check).toMatch(/pg_isready/);
    expect(check).toMatch(/-h\s+127\.0\.0\.1/);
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

  describe('the URL of the migration step', () => {
    const urlFor = (env: Record<string, string>): string => {
      const result = spawnSync(
        process.execPath,
        ['--input-type=module', '-e', `import { migratorUrl } from ${JSON.stringify(path.join(repoRoot, 'packages/db/bin/migrator-url.mjs'))}; process.stdout.write(migratorUrl(JSON.parse(process.env.TEST_ENV)));`],
        { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', TEST_ENV: JSON.stringify(env) } },
      );
      expect(result.stderr).toBe('');
      return result.stdout;
    };
    // The components Compose loads from the example file, with the password of the failure case.
    const shipped = (): Record<string, string> => {
      const env: Record<string, string> = {};
      for (const line of readFileSync(path.join(repoRoot, '.env.example'), 'utf8').split('\n')) {
        const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
        if (m !== null) env[m[1]!] = m[2]!;
      }
      return env;
    };

    it('compose passes the components, not a URL with the raw password in it', () => {
      const command = joined(migrate().command);
      expect(command).not.toContain('MIGRATOR_DB_PASSWORD');
      expect(command).not.toContain('DATABASE_URL');
      expect(command).toContain('bin/migrate.mjs');
    });

    it('a password with @, / and : round-trips literally to host postgres and database document_translator', () => {
      const env = { ...shipped(), MIGRATOR_DB_PASSWORD: 'p@ss/w:rd' };
      delete env.DATABASE_URL;
      const url = new URL(urlFor(env));
      expect(url.hostname).toBe('postgres');
      expect(url.port).toBe('5432');
      expect(url.pathname).toBe('/document_translator');
      expect(url.username).toBe('migrator');
      expect(decodeURIComponent(url.password)).toBe('p@ss/w:rd');
    });

    it('an application DATABASE_URL in the shared .env never selects the role of the migration step', () => {
      // What the container sees: the example file, then the operator's .env (here with the application URL the API
      // and the worker accept), then the service's own `environment`, which Compose applies last.
      const operator = { DATABASE_URL: 'postgresql://app:secret@postgres:5432/document_translator' };
      const own = migrate().environment ?? {};
      const seen = { ...shipped(), ...operator, ...Object.fromEntries(Object.entries(own).map(([k, v]) => [k, String(v ?? '')])) };
      const url = new URL(urlFor(seen));
      expect(url.username).toBe('migrator');
      expect(url.hostname).toBe('postgres');
    });

    it('an explicit DATABASE_URL still wins, and without components the URL is empty', () => {
      expect(urlFor({ ...shipped(), DATABASE_URL: 'postgres://x:y@h:1/d' })).toBe('postgres://x:y@h:1/d');
      expect(urlFor({})).toBe('');
    });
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
