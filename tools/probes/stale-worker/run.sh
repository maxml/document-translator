#!/usr/bin/env bash
# Entry script for the stale-worker probe.
# Usage: run.sh            (fence on and fence off)
#        run.sh --parts    (prelude and the five rows)
# The script starts a throwaway database through lib.sh, prepares the
# schemas and roles, then runs probe.mjs against it.
set -u
cd "$(dirname "$0")"

# Mode selection.
case "${1:-}" in
  --parts) MODE=parts ;;
  "") MODE=full ;;
  *) echo "usage: run.sh [--parts]" >&2; exit 2 ;;
esac

# State directory and helpers; the trap tears the database down on exit.
PROBE_STATE=$(mktemp -d "${TMPDIR:-/tmp}/probe.XXXXXX")
export PROBE_STATE
. ./lib.sh
trap pg_stop EXIT
fail() { echo "FAILED: $1"; exit 1; }

echo "### probe: stale-worker (mode: $MODE)"
probe_header || fail "header"

# Compare the pinned versions with the registry (informational only).
echo "### registry read $(date -u +%Y-%m-%d)"
for pkg in pg-boss pg @prisma/client prisma; do
  pinned=$(PKG="$pkg" node -p 'const p = JSON.parse(require("fs").readFileSync("package.json", "utf8")); const n = process.env.PKG; (p.dependencies && p.dependencies[n]) || (p.devDependencies && p.devDependencies[n]) || "unknown"') || pinned="unknown"
  latest=$(npm view "$pkg" version 2>/dev/null) || latest=""
  [ -n "$latest" ] || latest="unavailable"
  echo "$pkg: pinned $pinned, registry latest $latest"
done

# Dependencies and generated client.
load_gate "npm ci"
npm ci --no-audit --no-fund --silent || fail "npm ci"
npx prisma generate >/dev/null 2>&1 || fail "prisma generate"
echo "prisma client generated"

# Database, roles, ledger tables, queue schema, grants.
pg_start || fail "pg_start"
psql_as postgres probe setup.sql || fail "setup.sql"
psql_as probe_migrator migrator schema.sql || fail "schema.sql"
node prepare.mjs || fail "prepare"
psql_as probe_migrator migrator pgboss-grants.sql || fail "pgboss-grants.sql"
echo "application role granted on the queue schema"

# Run the probe.
load_gate "probe"
node probe.mjs "$MODE" || fail "probe $MODE"

echo "### result: probe exited 0"
exit 0
