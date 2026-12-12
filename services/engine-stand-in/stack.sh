#!/usr/bin/env bash
set -euo pipefail

# Starts the stack with the stand-in in place of the engine, translates a fixture from a container on the
# internal engine network (the stand-in publishes no port), reads the request
# count from the log route and checks that the default stack lists no stand-in. Removes what it created.
# Env: STACK_PROJECT (compose project name), STACK_SERVICES (more services to start with the stand-in, for
# example `api`; default none). The client is a one-off container on the same internal network.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd "$DIR/../.." && pwd -P)"
cd "$ROOT"
PROJECT="${STACK_PROJECT:-dt074-stack-$(date +%s)-$$}"
SERVICES="${STACK_SERVICES:-}"
OVERRIDE=(-f docker-compose.yml -f compose/overrides/engine-stand-in.yml)
BASE=(-f docker-compose.yml)
FIXTURE=$'# Title\n\nHello world.'

fail() {
  echo "stack: $*" >&2
  exit 1
}

# 1. The default stack has no stand-in; the override swaps it for the real engine.
default_services="$(docker compose -p "$PROJECT" "${BASE[@]}" config --services)"
grep -qx 'translate-engine' <<<"$default_services" || fail "the default stack lists no translate-engine"
if grep -q 'stand-in' <<<"$default_services"; then fail "the default stack lists a stand-in"; fi
override_services="$(docker compose -p "$PROJECT" "${OVERRIDE[@]}" config --services)"
grep -qx 'engine-stand-in' <<<"$override_services" || fail "the override lists no engine-stand-in"
if grep -qx 'translate-engine' <<<"$override_services"; then fail "the override still lists the real engine"; fi

# The project must not exist yet: a container or a volume that carries its label belongs to someone else, and
# the cleanup below removes the whole project, volumes included. Refuse before anything destructive is registered.
LABEL="label=com.docker.compose.project=$PROJECT"
existing="$(docker ps -a -q --filter "$LABEL")$(docker volume ls -q --filter "$LABEL")"
[[ -z "$existing" ]] || fail "compose project '$PROJECT' already exists (a container or a volume carries its label); refusing to touch it"

# From here every resource of the project is created by this run.
cleanup() {
  docker compose -p "$PROJECT" "${OVERRIDE[@]}" down --volumes --remove-orphans --rmi local >/dev/null 2>&1 || true
}
trap cleanup EXIT

# 2. Start the stack and wait for the services to be healthy.
# shellcheck disable=SC2086
docker compose -p "$PROJECT" "${OVERRIDE[@]}" up -d --build --wait --wait-timeout 600 engine-stand-in $SERVICES

# 3. Translate the fixture from a container on the internal network, then read the log route.
node_in_api() {
  docker compose -p "$PROJECT" "${OVERRIDE[@]}" run --rm --no-deps -T -e "FIXTURE=$FIXTURE" -e TRANSLATE_ENGINE_URL=http://translate-engine:5000 --entrypoint node engine-stand-in -e "$1"
}
translated="$(node_in_api "
fetch(process.env.TRANSLATE_ENGINE_URL + '/translate', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ q: process.env.FIXTURE, source: 'en', target: 'uk', format: 'text' }),
}).then((r) => r.json()).then((j) => console.log(JSON.stringify(j)));
")"
echo "stack: engine answered $translated"
grep -q 'stand-in uk' <<<"$translated" || fail "the answer is not the stand-in's marked translation"
count="$(node_in_api "
fetch(process.env.TRANSLATE_ENGINE_URL + '/_stand-in/log?path=/translate')
  .then((r) => r.json()).then((j) => console.log(j.count));
")"
[[ "$count" == "1" ]] || fail "expected 1 translate request in the log, got '$count'"
echo "stack: ok (1 translate request logged)"
