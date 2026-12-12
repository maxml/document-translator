#!/usr/bin/env bash
set -euo pipefail

# Starts the stack with the stand-in in place of the engine, checks that the stand-in starts under the
# engine alias and answers a translation of a fixture exactly (the request comes from a container on the
# internal engine network, the stand-in publishes no port), reads the request count from the log route and
# checks that the default stack lists no stand-in. It does NOT prove a translation through the API: the API
# has no translation route yet. Removes what it created.
# Env: STACK_SERVICES (more services to start with the stand-in, for example `api`; default none).
# The compose project name is always generated, unique per invocation; a caller-chosen name is refused.
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd "$DIR/../.." && pwd -P)"
cd "$ROOT"

fail() {
  echo "stack: $*" >&2
  exit 1
}

[[ -z "${STACK_PROJECT:-}" ]] || fail "STACK_PROJECT is not supported: the project name is generated per run, so the cleanup can only target this run's own project"
PROJECT="dt074-stack-$(date +%s)-$$-${RANDOM}${RANDOM}"
SERVICES="${STACK_SERVICES:-}"
OVERRIDE=(-f docker-compose.yml -f compose/overrides/engine-stand-in.yml)
BASE=(-f docker-compose.yml)
FIXTURE=$'# Title\n\nHello world.'
# The stand-in answers {"translatedText": "[stand-in <target> <native>] <input>"}; JSON.stringify writes the newlines
# as \n. The native name of uk is the two Cyrillic letters U+0443 U+043A, given here as their UTF-8 bytes.
EXPECTED=$'{"translatedText":"[stand-in uk \xd1\x83\xd0\xba] # Title\\n\\nHello world."}'

# 1. The default stack has no stand-in; the override swaps it for the real engine.
default_services="$(docker compose -p "$PROJECT" "${BASE[@]}" config --services)"
grep -qx 'translate-engine' <<<"$default_services" || fail "the default stack lists no translate-engine"
if grep -q 'stand-in' <<<"$default_services"; then fail "the default stack lists a stand-in"; fi
override_services="$(docker compose -p "$PROJECT" "${OVERRIDE[@]}" config --services)"
grep -qx 'engine-stand-in' <<<"$override_services" || fail "the override lists no engine-stand-in"
if grep -qx 'translate-engine' <<<"$override_services"; then fail "the override still lists the real engine"; fi

# Second guard behind the unique generated name: a container or a volume that already carries the label is not
# ours, and the cleanup below removes the whole project, volumes included. Refuse before it is registered.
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
[[ "$translated" == "$EXPECTED" ]] || fail "the answer is not the expected response: $EXPECTED"
count="$(node_in_api "
fetch(process.env.TRANSLATE_ENGINE_URL + '/_stand-in/log?path=/translate')
  .then((r) => r.json()).then((j) => console.log(j.count));
")"
[[ "$count" == "1" ]] || fail "expected 1 translate request in the log, got '$count'"
echo "stack: ok (the stand-in started under the engine alias, answered the fixture exactly, 1 translate request logged)"
