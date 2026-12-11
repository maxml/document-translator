#!/usr/bin/env bash
# Probe entry script: queue-heartbeat.
# Starts a throwaway Postgres, migrates the pg-boss schema as the migrator,
# grants the application role, then runs heartbeat.mjs against it.
#
# Environment:
#   HEARTBEAT=on|off   (default: on) inherited unchanged by heartbeat.mjs.
#                      "off" is the mutation: the run then prints a second
#                      delivery and fails.
set -u
cd "$(dirname "$0")"

PROBE_STATE=$(mktemp -d "${TMPDIR:-/tmp}/probe.XXXXXX"); export PROBE_STATE
. ./lib.sh
trap pg_stop EXIT
fail() { echo "FAILED: $1"; exit 1; }

echo "### probe: queue-heartbeat"
probe_header || fail "header"

echo "### registry read $(date -u +%Y-%m-%d)"
for pkg in pg-boss pg; do
  pinned=$(node -p "const p=require('./package.json'); (p.dependencies||{})[process.argv[1]] || (p.devDependencies||{})[process.argv[1]] || 'unpinned'" "$pkg") || pinned="unknown"
  latest=$(npm view "$pkg" version 2>/dev/null) || latest=""
  [ -n "$latest" ] || latest="unavailable"
  echo "$pkg: pinned $pinned, registry latest $latest"
done

load_gate "npm ci"
npm ci --no-audit --no-fund --silent || fail "npm ci"

pg_start || fail "pg_start"
psql_as postgres probe setup.sql || fail "setup.sql"
node prepare.mjs || fail "prepare"
psql_as probe_migrator migrator pgboss-grants.sql || fail "pgboss-grants.sql"
echo "application role granted on the queue schema"

load_gate "probe"
echo "### heartbeat probe (HEARTBEAT=${HEARTBEAT:-on})"
node heartbeat.mjs || fail "heartbeat"

echo "### result: every step exited 0"
exit 0
