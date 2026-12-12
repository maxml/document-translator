#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { unsafeDrops } from './drop-check.mjs';
import { migratorUrl } from './migrator-url.mjs';

const packageDir = path.resolve(import.meta.dirname, '..');
const databaseUrl = migratorUrl(process.env);
const secrets = [databaseUrl, process.env.MIGRATOR_DB_PASSWORD];
let client = null;

try {
  const url = new URL(databaseUrl);
  secrets.push(url.password);
  secrets.push(decodeURIComponent(url.password));
} catch { /* Let pg report an invalid URL without echoing it. */ }

function redact(value) {
  return secrets.filter(Boolean).reduce(
    (text, secret) => text.split(secret).join('[redacted]'),
    String(value),
  );
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function fail(message) {
  const line = redact(message).replace(/\s+/g, ' ').trim();
  console.error(`migrate: ${line}`);
  process.exit(1);
}

async function closeClient() {
  const current = client;
  client = null;
  if (current) await current.end().catch(() => {});
}

async function connectClient() {
  const next = new pg.Client({ connectionString: databaseUrl });
  client = next;
  try {
    await next.connect();
    return next;
  } catch (error) {
    await closeClient();
    throw error;
  }
}

async function refuse(message) {
  await closeClient();
  fail(message);
}

function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

async function isFile(file) {
  try {
    return (await stat(file)).isFile();
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

async function listFolders(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const folders = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = path.join(directory, entry.name, 'migration.sql');
    if (await isFile(file)) folders.push({ name: entry.name, file });
  }
  folders.sort((a, b) => compareStrings(a.name, b.name));
  return folders;
}

async function appliedNames(db) {
  const table = await db.query(
    "SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS present",
  );
  if (!table.rows[0].present) return new Set();
  const result = await db.query(
    'SELECT migration_name FROM public._prisma_migrations ' +
      'WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
  );
  return new Set(result.rows.map((row) => row.migration_name));
}

async function checkDomains(folders, schemaDir) {
  for (const folder of folders) {
    const domain = folder.name.slice(folder.name.lastIndexOf('_') + 1);
    const schema = path.join(schemaDir, `${domain}.prisma`);
    if (!(await isFile(schema))) {
      await refuse(`folder ${folder.name}: missing schema ${schema}`);
    }
  }
}

async function checkOrder(folders, applied) {
  const last = [...applied].sort(compareStrings).at(-1);
  if (!last) return;
  for (const folder of folders) {
    if (!applied.has(folder.name) && folder.name < last) {
      await refuse(
        `folder ${folder.name} sorts before last applied migration ${last}; ` +
          'rename it to a timestamp after the last applied one',
      );
    }
  }
}

async function checkDrops(folders, applied) {
  for (const folder of folders) {
    if (applied.has(folder.name)) continue;
    const sql = await readFile(folder.file, 'utf8');
    // Unsafe drops are decided by the drop-check module.
    const reasons = unsafeDrops(sql);
    if (reasons.length > 0) {
      await refuse(`folder ${folder.name}: refused, ${reasons.join('; ')}`);
    }
  }
}

// Store the application role name for the migrations as the function public.dt_app_role(): PostgreSQL
// lets only a superuser set a custom setting at role level, and the migrator is not one.
async function recordAppRole(db, appUser) {
  const sql = await db.query(
    "SELECT format('CREATE OR REPLACE FUNCTION public.dt_app_role() RETURNS text LANGUAGE sql IMMUTABLE AS %L', format('SELECT %L::text', $1::text)) AS statement",
    [appUser],
  );
  await db.query(sql.rows[0].statement);
}

// Refuse when the application role holds a privilege it must not.
async function verifyAppRole(db, appUser) {
  const checks = [
    ['CREATE on schema public', "SELECT has_schema_privilege($1, 'public', 'CREATE') AS held"],
    ['CREATE on the database', "SELECT has_database_privilege($1, current_database(), 'CREATE') AS held"],
    ['UPDATE on jobs.state', "SELECT has_column_privilege($1, 'public.jobs', 'state', 'UPDATE') AS held"],
    ['UPDATE on jobs.event_seq', "SELECT has_column_privilege($1, 'public.jobs', 'event_seq', 'UPDATE') AS held"],
    ['INSERT on jobs.event_seq', "SELECT has_column_privilege($1, 'public.jobs', 'event_seq', 'INSERT') AS held"],
    ['DELETE on jobs', "SELECT has_table_privilege($1, 'public.jobs', 'DELETE') AS held"],
    ['INSERT on job_events', "SELECT has_table_privilege($1, 'public.job_events', 'INSERT') AS held"],
    ['UPDATE on job_events', "SELECT has_table_privilege($1, 'public.job_events', 'UPDATE') AS held"],
    ['DELETE on job_events', "SELECT has_table_privilege($1, 'public.job_events', 'DELETE') AS held"],
    ['a superuser, role-creating or database-creating role', 'SELECT (rolsuper OR rolcreaterole OR rolcreatedb) AS held FROM pg_roles WHERE rolname = $1'],
  ];
  for (const [label, query] of checks) {
    let held;
    try {
      const result = await db.query(query, [appUser]);
      held = result.rows[0]?.held;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await refuse(`application role ${appUser} cannot be checked: ${message}`);
    }
    if (held === true) {
      await refuse(
        `application role ${appUser} holds a privilege it must not: ${label}`,
      );
    }
  }
}

function runDeploy(directory, env) {
  const executable = path.join(directory, 'node_modules', '.bin', 'prisma');
  const result = spawnSync(executable, ['migrate', 'deploy'], {
    cwd: directory,
    env,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  const stdout = result.stdout || '';
  const stderr = result.stderr || '';
  // Replay captured output without inheriting the child's stdio.
  process.stdout.write(redact(stdout));
  process.stderr.write(redact(stderr));
  if (result.error || result.status !== 0 || result.signal) {
    const trimmed = stderr.trimEnd();
    const tail = trimmed ? trimmed.split(/\r?\n/).slice(-20).join(' | ') : '';
    const cause =
      result.error?.message || (result.signal ? `signal ${result.signal}` : '');
    const detail = tail || cause;
    fail(`prisma migrate deploy failed${detail ? `: ${detail}` : ''}`);
  }
}

async function runLoaders(db, seedRoot) {
  const entries = await readdir(seedRoot, { withFileTypes: true });
  const loaders = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = path.join(seedRoot, entry.name, 'seed', 'load.mjs');
    if (await isFile(file)) loaders.push(file);
  }
  loaders.sort(compareStrings);
  for (const file of loaders) {
    try {
      await db.query('BEGIN');
      const mod = await import(pathToFileURL(file).href);
      await mod.default(db);
      await db.query('COMMIT');
    } catch (error) {
      try {
        await db.query('ROLLBACK');
      } catch {
        // The connection may already be broken.
      }
      await closeClient();
      fail(`seed loader ${file} failed: ${errorMessage(error)}`);
    }
  }
}

async function main() {
  if (!databaseUrl) fail('DATABASE_URL is required');
  const migrationsDir = path.resolve(
    process.env.DT_MIGRATIONS_DIR ||
      path.join(packageDir, 'prisma', 'migrations'),
  );
  const schemaDir = path.resolve(
    process.env.DT_SCHEMA_DIR || path.join(packageDir, 'prisma', 'schema'),
  );
  const seedRoot = path.resolve(process.env.DT_SEED_ROOT || path.join(packageDir, '..'));
  const migratorUser = process.env.MIGRATOR_DB_USER || 'migrator';
  const appUser = process.env.APP_DB_USER || 'app';
  const db = await connectClient();
  const current = await db.query('SELECT current_user');
  if (current.rows[0]?.current_user !== migratorUser) {
    await refuse('this step runs only as the migrator role');
  }
  if (current.rows[0]?.current_user === appUser) {
    await refuse('this step never runs as the application role');
  }
  const folders = await listFolders(migrationsDir);
  await checkDomains(folders, schemaDir);
  const applied = await appliedNames(db);
  await checkOrder(folders, applied);
  await checkDrops(folders, applied);
  // All refusals above happen before Prisma can change the database.
  await recordAppRole(db, appUser);
  await closeClient();
  runDeploy(packageDir, {
    ...process.env,
    DATABASE_URL: databaseUrl,
    DT_MIGRATIONS_DIR: migrationsDir,
    DT_SCHEMA_DIR: schemaDir,
  });
  await connectClient();
  await verifyAppRole(client, appUser);
  await runLoaders(client, seedRoot);
  await closeClient();
  console.log('migrate: done');
}

main().catch(async (error) => {
  await closeClient();
  fail(errorMessage(error));
});
