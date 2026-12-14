#!/bin/sh
# Run the packages/db tests against a throwaway PostgreSQL container (Docker).
# Why: tests need the real roles/timezone; the image is built from compose/postgres (the pin lives in its Dockerfile,
# the role script is copied in, not mounted, so the modes of the clone's files do not matter).
# Usage: sh packages/db/test/run-with-postgres.sh [jest args]
# Exits with jest's exit code; the container is stopped using its recorded id only.
set -eu
ROOT=$(git rev-parse --show-toplevel)
STATE_DIR=${DT_TEST_STATE_DIR:-$(mktemp -d)}
mkdir -p "$STATE_DIR"
# The build gets a Docker configuration directory of its own: the builder writes its state there, and the home
# directory may be read-only.
BUILD_CONFIG=$(mktemp -d)
IMAGE=$(DOCKER_CONFIG="$BUILD_CONFIG" docker build -q "$ROOT/compose/postgres" | tail -n 1) || IMAGE=
rm -rf "$BUILD_CONFIG"
[ -n "$IMAGE" ] || { echo "cannot build the postgres image of compose/postgres" >&2; exit 2; }
envval() {
  v=$(grep -m1 "^$1=" "$ROOT/.env.example" | cut -d= -f2-)
  [ -n "$v" ] || { echo "missing $1 in .env.example" >&2; exit 2; }
  printf '%s\n' "$v"
}
POSTGRES_DB=$(envval POSTGRES_DB)
POSTGRES_USER=$(envval POSTGRES_USER)
POSTGRES_PASSWORD=$(envval POSTGRES_PASSWORD)
MIGRATOR_DB_USER=$(envval MIGRATOR_DB_USER)
MIGRATOR_DB_PASSWORD=$(envval MIGRATOR_DB_PASSWORD)
APP_DB_USER=$(envval APP_DB_USER)
APP_DB_PASSWORD=$(envval APP_DB_PASSWORD)
CID=$(docker run -d -p 127.0.0.1::5432 \
  -e POSTGRES_DB="$POSTGRES_DB" -e POSTGRES_USER="$POSTGRES_USER" -e POSTGRES_PASSWORD="$POSTGRES_PASSWORD" \
  -e MIGRATOR_DB_USER="$MIGRATOR_DB_USER" -e MIGRATOR_DB_PASSWORD="$MIGRATOR_DB_PASSWORD" \
  -e APP_DB_USER="$APP_DB_USER" -e APP_DB_PASSWORD="$APP_DB_PASSWORD" -e TZ=UTC \
  "$IMAGE" postgres -c timezone=UTC -c max_connections=200)
printf '%s\n' "$CID" > "$STATE_DIR/container.id"
cleanup() {
  id=$(cat "$STATE_DIR/container.id" 2>/dev/null) || return 0
  docker stop "$id" >/dev/null 2>&1 || true
  if docker rm -v "$id" >/dev/null 2>&1; then echo "stopped container $id"; fi
  return 0
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
ready=0; i=0
while [ "$i" -lt 60 ]; do
  if docker exec "$CID" pg_isready -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null 2>&1 \
    && [ "$(docker exec "$CID" psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select 1 from pg_roles where rolname='$APP_DB_USER'" 2>/dev/null)" = 1 ]; then
    ready=1; break
  fi
  i=$((i + 1)); sleep 1
done
[ "$ready" = 1 ] || { echo "postgres not ready after 60 tries" >&2; exit 3; }
PORT=$(docker port "$CID" 5432/tcp | head -n1 | sed 's/.*://')
export DT_TEST_ADMIN_URL="postgres://$POSTGRES_USER:$POSTGRES_PASSWORD@127.0.0.1:$PORT/postgres"
export DT_TEST_MIGRATOR_URL="postgres://$MIGRATOR_DB_USER:$MIGRATOR_DB_PASSWORD@127.0.0.1:$PORT/postgres"
export DT_TEST_APP_URL="postgres://$APP_DB_USER:$APP_DB_PASSWORD@127.0.0.1:$PORT/postgres"
set +e
(cd "$ROOT/packages/db" && pnpm exec jest --config jest.config.js --maxWorkers=2 "$@")
RC=$?
set -e
exit "$RC"
