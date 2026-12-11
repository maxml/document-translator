#!/usr/bin/env bash
# Probe queue-transaction: transactional job and ledger writes in pg-boss, the
# privileges the application role needs, and where completion predicates live.
set -u
cd "$(dirname "$0")"

PROBE_STATE=$(mktemp -d "${TMPDIR:-/tmp}/probe.XXXXXX"); export PROBE_STATE
. ./lib.sh
trap pg_stop EXIT

fail() { echo "FAILED: $1"; exit 1; }

echo "### probe: queue-transaction"
probe_header || fail "header"

# Pinned versions come from package.json, latest versions from the npm registry.
echo "### registry read $(date -u +%Y-%m-%d)"
for pkg in pg-boss pg @prisma/client prisma; do
    pinned=$(PROBE_PKG="$pkg" node -p "const p=require('./package.json');const n=process.env.PROBE_PKG;(p.dependencies||{})[n]||(p.devDependencies||{})[n]||'unknown'" 2>/dev/null || echo "unknown")
    latest=$(npm view "$pkg" version 2>/dev/null || true)
    latest=${latest:-unavailable}
    echo "$pkg: pinned $pinned, registry latest $latest"
done

load_gate "npm ci" || fail "load_gate"
npm ci --no-audit --no-fund --silent || fail "npm ci"
npx prisma generate >/dev/null 2>&1 || fail "prisma generate"
prisma_version=$(node -p "require('./package.json').devDependencies.prisma" 2>/dev/null || echo "unknown")
echo "prisma client generated (prisma $prisma_version)"

pg_start || fail "pg_start"
psql_as postgres probe setup.sql || fail "setup.sql"
psql_as probe_migrator migrator schema.sql || fail "schema.sql"

node prepare.mjs \
    'qt-tx:{"retryLimit":1,"expireInSeconds":60}' \
    'qt-ladder:{"retryLimit":2,"retryDelay":0,"expireInSeconds":60}' \
    'qt-delivery:{"retryLimit":2,"retryDelay":0,"expireInSeconds":5}' \
    || fail "prepare"

echo "### A. privileges the application role needs on the queue schema (migration switched off)"
node ladder.mjs || fail "ladder"
psql_as probe_migrator migrator pgboss-grants.sql || fail "pgboss-grants.sql"
echo "pgboss-grants.sql applied as the migrator"

echo "### B. job and ledger row in one transaction"
node tx.mjs || fail "tx"

echo "### C. delivery after a worker never completes"
node delivery.mjs || fail "delivery"

echo "### D. where the library writes the completion predicates"
node source.mjs || fail "source"

echo "### result: every step exited 0"
exit 0
