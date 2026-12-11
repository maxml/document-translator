#!/usr/bin/env bash
# Probe entry script: ledger.
# Starts a throwaway Postgres, creates roles and the ledger schema, then asks
# the same questions of the database (A, B) and of a JSON lines file (C).
set -u
cd "$(dirname "$0")"

PROBE_STATE=$(mktemp -d "${TMPDIR:-/tmp}/probe.XXXXXX"); export PROBE_STATE
. ./lib.sh
trap pg_stop EXIT
fail() { echo "FAILED: $1"; exit 1; }

echo "### probe: ledger"
probe_header || fail "header"

echo "### registry read $(date -u +%Y-%m-%d)"
for pkg in pg-boss pg @prisma/client prisma; do
  pinned=$(node -p "const p=require('./package.json'); (p.dependencies||{})[process.argv[1]] || (p.devDependencies||{})[process.argv[1]] || 'unpinned'" "$pkg") || pinned="unknown"
  latest=$(npm view "$pkg" version 2>/dev/null) || latest=""
  [ -n "$latest" ] || latest="unavailable"
  echo "$pkg: pinned $pinned, registry latest $latest"
done

load_gate "npm ci"
npm ci --no-audit --no-fund --silent || fail "npm ci"

npx prisma generate >/dev/null 2>&1 || fail "prisma generate"
echo "prisma client generated"

pg_start || fail "pg_start"
psql_as postgres probe setup.sql || fail "setup.sql"
psql_as probe_migrator migrator schema.sql || fail "schema.sql"

load_gate "probe"

echo "### A. what the application role may do to the ledger"
node roles.mjs || fail "roles"

echo "### B. reserved and never settled, double billing, memo"
node calls.mjs || fail "calls"

echo "### C. the same questions asked of a JSON lines file"
node jsonl.mjs || fail "jsonl"

echo "### result: every step exited 0"
exit 0
