#!/usr/bin/env bash
# Kills the quarantine state machine at every step on PostgreSQL, recovers, and prints the state per kill point.
# Needs node, npm and docker. The database container is removed by the id docker printed when it started.
set -u
here=$(cd "$(dirname "$0")" && pwd)
cd "$here" || exit 1
PG_IMAGE=${PG_IMAGE:-postgres:16}
cid=""

cleanup() { [ -n "$cid" ] && docker rm -f "$cid" >/dev/null 2>&1; return 0; }
trap cleanup EXIT

[ -d node_modules/pg ] || timeout 300 npm ci --ignore-scripts --no-audit --no-fund >/dev/null || { echo "npm ci failed"; exit 1; }

# throwaway database on a loopback port chosen by docker; the data directory is memory, only the app process is killed in this probe
cid=$(docker run -d -e POSTGRES_PASSWORD=probe -e POSTGRES_DB=probe -p 127.0.0.1::5432 --tmpfs /var/lib/postgresql/data "$PG_IMAGE") || exit 1
port=$(docker port "$cid" 5432/tcp | head -1 | sed 's/.*://')
export DATABASE_URL="postgresql://postgres:probe@127.0.0.1:$port/probe"
export ROOT=$(mktemp -d)
for _ in $(seq 1 100); do
  node src/cli.mjs init >/dev/null 2>&1 && break
  sleep 0.3
done
node src/cli.mjs init >/dev/null 2>&1 || { echo "database did not come up"; rm -rf "$ROOT"; exit 1; }
rm -rf "$ROOT"

node src/driver.mjs "$DATABASE_URL"
