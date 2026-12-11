#!/usr/bin/env node
// The production migration step for Prisma + Postgres (the command table's `migrate.run`
// inner command: `node prisma/migrate-deploy.cjs`, run from the api release directory).
//
// `prisma migrate deploy` exits 0 when there is nothing to apply, which includes the case
// where the release ships no migrations at all. This script runs it and then checks the
// post-condition: the migrations recorded as applied in `_prisma_migrations` are exactly
// the migration directories shipped in `prisma/migrations/`, that set is not empty, and each
// shipped migration.sql hashes (SHA-256) to the checksum Prisma stored when it applied it
// (an applied migration edited afterwards is not silently accepted).
// Otherwise it exits non-zero and names what is missing or differs.
//
// `--verify` runs only the check (used by the part-gate test).
'use strict';
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { existsSync, readdirSync, readFileSync } = require('node:fs');
const { join } = require('node:path');

const root = join(__dirname, '..');
const migrationsDir = join(__dirname, 'migrations');

function fail(message) {
  console.error(`migrate-deploy: ${message}`);
  process.exit(1);
}

/** Names of the shipped migrations: the directories holding a migration.sql. */
function shippedMigrations() {
  if (!existsSync(migrationsDir)) return [];
  return readdirSync(migrationsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(migrationsDir, e.name, 'migration.sql')))
    .map((e) => e.name)
    .sort();
}

async function appliedMigrations() {
  // Prisma 7 needs a driver adapter for every client, so the check reads the table with `pg`
  // (the driver under @prisma/adapter-pg) instead of starting a PrismaClient.
  const { Client } = require(require.resolve('pg', { paths: [root] }));
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rows } = await client.query(
      'SELECT migration_name, checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL',
    );
    // name -> the SHA-256 Prisma stored for the file as it was applied
    return new Map(rows.map((r) => [r.migration_name, r.checksum]));
  } finally {
    await client.end();
  }
}

async function verify() {
  const shipped = shippedMigrations();
  if (shipped.length === 0) {
    fail(`no migrations shipped (${migrationsDir} is missing or holds no migration.sql)`);
  }
  const applied = await appliedMigrations();
  const unapplied = shipped.filter((name) => !applied.has(name));
  if (unapplied.length > 0) fail(`shipped but not applied: ${unapplied.join(', ')}`);
  // A shipped file edited after it was applied keeps its name; only its checksum differs.
  const edited = shipped.filter((name) => {
    const sha = createHash('sha256')
      .update(readFileSync(join(migrationsDir, name, 'migration.sql')))
      .digest('hex');
    return applied.get(name) !== sha;
  });
  if (edited.length > 0) {
    fail(`shipped file differs from the one applied (checksum mismatch): ${edited.join(', ')}`);
  }
  const shippedSet = new Set(shipped);
  const unknown = [...applied.keys()].filter((name) => !shippedSet.has(name));
  if (unknown.length > 0) fail(`applied but not shipped in this release: ${unknown.join(', ')}`);
  console.log(`migrate-deploy: ${shipped.length} migration(s) shipped and applied`);
}

async function main() {
  if (process.argv.includes('--verify')) return verify();
  // Fail before running anything when there is nothing to apply.
  if (shippedMigrations().length === 0) {
    fail(`no migrations shipped (${migrationsDir} is missing or holds no migration.sql)`);
  }
  const run = spawnSync(join(root, 'node_modules/.bin/prisma'), ['migrate', 'deploy'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (run.status !== 0) fail(`prisma migrate deploy failed (status ${run.status ?? run.signal})`);
  return verify();
}

main().catch((error) => fail(String(error && error.stack ? error.stack : error)));
