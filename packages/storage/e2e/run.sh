#!/usr/bin/env bash
set -u -o pipefail
fail() {
  printf 'FAILED: %s\n' "$1" >&2
  exit 1
}
usage() {
  printf 'Usage: packages/storage/e2e/run.sh [--fresh-volume]\n' >&2
}
if [ "$#" -gt 1 ] || { [ "$#" -eq 1 ] && [ "$1" != "--fresh-volume" ]; }; then
  usage
  exit 64
fi
MODE=normal
if [ "$#" -eq 1 ]; then
  MODE=fresh
fi
SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd) || fail "cannot resolve script directory"
ROOT=$(cd -- "$SCRIPT_DIR/../../.." && pwd) || fail "cannot resolve repository root"
if ! cd -- "$ROOT"; then
  fail "cannot enter repository root"
fi
LOAD=$(awk 'NR == 1 { print $1 }' /proc/loadavg)
if [[ -z "$LOAD" ]]; then
  fail "cannot read system load"
fi
if awk -v value="$LOAD" 'BEGIN { exit !(value > 20) }'; then
  fail "system load is above 20"
fi
if [[ ! -f packages/storage/Dockerfile ]]; then
  printf '%s\n' 'packages/storage/Dockerfile is missing' >&2
  exit 2
fi
HOME_VALUE=${HOME:-/tmp}
ENVV=(env -i PATH="$PATH" HOME="$HOME_VALUE" DOCKER_CONFIG="${DOCKER_CONFIG:-$HOME_VALUE/.docker}")
if [[ -n ${DOCKER_HOST:-} ]]; then
  ENVV+=(DOCKER_HOST="$DOCKER_HOST")
fi
STATE_DIR=$(mktemp -d) || fail "cannot create state directory"
PROJECT="dt017-e2e-$$-$RANDOM"
printf '%s\n' "$PROJECT" > "$STATE_DIR/project" || fail "cannot record project name"
cleanup() {
  local status=$?
  trap - EXIT
  local recorded=""
  if [[ -f "$STATE_DIR/project" ]]; then
    IFS= read -r recorded < "$STATE_DIR/project"
    if [[ -n "$recorded" ]]; then
      if ! "${ENVV[@]}" docker compose -p "$recorded" -f packages/storage/e2e/compose.yml down --volumes --remove-orphans >/dev/null 2>&1; then
        if [[ "$status" -eq 0 ]]; then
          status=1
        fi
      fi
    fi
  fi
  if ! rm -rf "$STATE_DIR"; then
    if [[ "$status" -eq 0 ]]; then
      status=1
    fi
  fi
  exit "$status"
}
trap cleanup EXIT
dc() { "${ENVV[@]}" docker compose -p "$PROJECT" -f packages/storage/e2e/compose.yml "$@"; }
stage() { printf 'stage: %s\n' "$1"; }
if [[ "$MODE" == normal ]]; then
  stage "build"
  if ! dc build; then fail "compose build failed"; fi
  stage "start service"
  if ! dc up -d; then fail "compose up failed"; fi
  CID=$(dc ps -q store-writer)
  if [[ -z "$CID" ]]; then fail "could not record store-writer container id"; fi
  printf '%s\n' "$CID" > "$STATE_DIR/container-id" || fail "could not record container id"
  stage "put persistent file"
  PUT_OUTPUT=$(dc exec -T store-writer node /e2e/harness.cjs put /data/uploads 33554432 2>&1)
  if [[ "$?" -ne 0 ]]; then fail "persistent put failed"; fi
  KEY=$(printf '%s\n' "$PUT_OUTPUT" | sed -n 's/.*key=\([0-9a-f]\{32\}\).*/\1/p' | head -n 1)
  PUT_HASH=$(printf '%s\n' "$PUT_OUTPUT" | sed -n 's/.*sha256=\([0-9a-f]\{64\}\).*/\1/p' | head -n 1)
  if [[ ! "$KEY" =~ ^[0-9a-f]{32}$ || ! "$PUT_HASH" =~ ^[0-9a-f]{64}$ ]]; then fail "persistent put returned invalid output"; fi
  printf 'put sha256: %s\n' "$PUT_HASH"
  stage "kill service"
  if ! dc kill store-writer; then fail "could not kill store-writer"; fi
  INSPECT=$("${ENVV[@]}" docker inspect -f '{{.State.Running}} {{.State.ExitCode}}' "$CID")
  if [[ "$?" -ne 0 ]]; then fail "could not inspect stopped container"; fi
  if [[ "$INSPECT" != "false 137" ]]; then fail "store-writer did not stop with exit code 137"; fi
  stage "remove stopped container"
  if ! dc rm -f store-writer; then fail "could not remove stopped container"; fi
  stage "restart service"
  if ! dc up -d; then fail "could not restart store-writer"; fi
  stage "read persistent file after restart"
  READ_OUTPUT=$(dc exec -T store-writer node /e2e/harness.cjs read /data/uploads "$KEY" 2>&1)
  if [[ "$?" -ne 0 ]]; then fail "read after restart failed"; fi
  READ_HASH=$(printf '%s\n' "$READ_OUTPUT" | sed -n 's/.*sha256=\([0-9a-f]\{64\}\).*/\1/p' | head -n 1)
  if [[ ! "$PUT_HASH" =~ ^[0-9a-f]{64}$ || ! "$READ_HASH" =~ ^[0-9a-f]{64}$ || "$PUT_HASH" != "$READ_HASH" ]]; then fail "read after restart hash differs"; fi
  printf 'read after restart sha256: %s\n' "$READ_HASH"
  stage "test full disk refusal"
  FULL_OUTPUT=$(dc run --rm --no-deps -T --tmpfs /data/tmpfs:size=8m store-writer node /e2e/harness.cjs tmpfs-full 2>&1)
  if [[ "$?" -ne 0 ]]; then fail "tmpfs full-disk test failed"; fi
  if ! grep -Fxq 'refused=storage_full files=0' <<< "$FULL_OUTPUT"; then fail "tmpfs full-disk test did not refuse without files"; fi
  printf '%s\n' 'tmpfs full disk: refused storage_full, files written: 0'
else
  stage "check fresh volumes"
  VOLUMES=$("${ENVV[@]}" docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT")
  if [[ "$?" -ne 0 ]]; then fail "could not list project volumes"; fi
  if [[ -n "$VOLUMES" ]]; then fail "project volumes already exist"; fi
  stage "start fresh volumes"
  if ! dc up -d; then fail "could not start service on fresh volumes"; fi
  UID_OUTPUT=$(dc exec -T store-writer sh -c 'id -u' 2>&1)
  if [[ "$?" -ne 0 ]]; then fail "could not read service user uid"; fi
  if [[ "$UID_OUTPUT" != 10001 ]]; then fail "service user uid is not 10001"; fi
  printf 'service user uid: %s\n' "$UID_OUTPUT"
  for entry in uploaded_files:/data/uploads produced_files:/data/results; do
    name=${entry%%:*}
    path=${entry#*:}
    stage "test fresh volume $name"
    OUTPUT=$(dc exec -T store-writer node /e2e/harness.cjs put "$path" 4096 2>&1)
    if [[ "$?" -ne 0 ]]; then fail "put on fresh volume $name failed"; fi
    KEY=$(printf '%s\n' "$OUTPUT" | sed -n 's/.*key=\([0-9a-f]\{32\}\).*/\1/p' | head -n 1)
    HASH=$(printf '%s\n' "$OUTPUT" | sed -n 's/.*sha256=\([0-9a-f]\{64\}\).*/\1/p' | head -n 1)
    if [[ ! "$KEY" =~ ^[0-9a-f]{32}$ || ! "$HASH" =~ ^[0-9a-f]{64}$ ]]; then fail "put on fresh volume $name returned invalid output"; fi
    READ_OUTPUT=$(dc exec -T store-writer node /e2e/harness.cjs read "$path" "$KEY" 2>&1)
    if [[ "$?" -ne 0 ]]; then fail "read on fresh volume $name failed"; fi
    READ_HASH=$(printf '%s\n' "$READ_OUTPUT" | sed -n 's/.*sha256=\([0-9a-f]\{64\}\).*/\1/p' | head -n 1)
    if [[ "$READ_HASH" != "$HASH" ]]; then fail "read hash on fresh volume $name differs"; fi
    if ! dc exec -T store-writer node /e2e/harness.cjs delete "$path" "$KEY"; then fail "delete on fresh volume $name failed"; fi
    if dc exec -T store-writer node /e2e/harness.cjs read "$path" "$KEY" >/dev/null 2>&1; then fail "deleted file remains readable on fresh volume $name"; fi
    printf 'fresh volume %s: create ok, read ok, delete ok\n' "$name"
  done
fi
exit 0
