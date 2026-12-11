import { spawn } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as pg from 'pg';
import { adminUrl, appUrl, migratorUrl, repoRoot, withDatabase } from './env';

export interface TestDb {
  name: string;
  adminUrl: string;
  migratorUrl: string;
  appUrl: string;
  drop(): Promise<void>;
}

export interface StepResult {
  code: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
}

const maintenanceUrl = (): string => withDatabase(adminUrl(), 'postgres');

export async function connect(url: string): Promise<pg.Client> {
  const client = new pg.Client({ connectionString: url });
  // A forced DROP DATABASE kills idle connections; do not crash the worker on that.
  client.on('error', () => undefined);
  await client.connect();
  return client;
}

export async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = await connect(url);
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export async function createTestDatabase(owner: 'migrator' | 'app' = 'migrator'): Promise<TestDb> {
  const name = `dt020_${crypto.randomBytes(6).toString('hex')}`;
  await withClient(maintenanceUrl(), async (c) => {
    await c.query(`CREATE DATABASE "${name}" OWNER "${owner}"`);
  });
  return {
    name,
    adminUrl: withDatabase(adminUrl(), name),
    migratorUrl: withDatabase(migratorUrl(), name),
    appUrl: withDatabase(appUrl(), name),
    async drop(): Promise<void> {
      await withClient(maintenanceUrl(), async (c) => {
        await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      });
    },
  };
}

export function runMigrationStep(opts: { url: string; env?: Record<string, string> }): Promise<StepResult> {
  return new Promise<StepResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn(process.execPath, [path.join(repoRoot, 'packages/db/bin/migrate.mjs')], {
      cwd: repoRoot,
      env: { ...process.env, ...opts.env, DATABASE_URL: opts.url },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const finish = (result: StepResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ code: null, signal: 'SIGKILL', stdout, stderr });
    }, 100_000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (err) => finish({ code: null, signal: null, stdout, stderr: `${stderr}${String(err)}` }));
    child.on('close', (code, signal) => finish({ code, signal, stdout, stderr }));
  });
}

export async function migratedDatabase(): Promise<TestDb> {
  const db = await createTestDatabase('migrator');
  const { code, stderr } = await runMigrationStep({ url: db.migratorUrl });
  if (code !== 0) {
    await db.drop();
    throw new Error(`migration step failed: code=${code} stderr=${stderr}`);
  }
  return db;
}

export async function setDatabaseTimeZone(db: TestDb, zone: string): Promise<void> {
  if (!/^[A-Za-z_\/+\-0-9]+$/.test(zone)) {
    throw new Error(`invalid time zone: ${zone}`);
  }
  await withClient(maintenanceUrl(), async (c) => {
    await c.query(`ALTER DATABASE "${db.name}" SET timezone TO '${zone}'`);
  });
}

// Lazily loads the production package so a missing package fails only the test that calls it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports
export function loadDb(): any {
  return require('../../src');
}
