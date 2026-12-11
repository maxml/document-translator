#!/usr/bin/env bash
# Probe: does a named Docker volume keep its data when the container is killed,
# and what does a writer killed in the middle of a write leave behind?
#   A. A file written and synced to a named volume: is it intact after SIGKILL and restart?
#   B. A writer killed mid-write: what is left at the final name when it writes straight
#      to the final name, and when it writes through a temporary name and renames at the end?
# Output goes to stdout only. The host needs only docker, coreutils and bash.

set -u
set -o pipefail

IMAGE="node:24.14.1-slim"
VOLUME="dt016-probe-$$-$RANDOM"
CHUNK=1048576
TOTAL=1024
KILL_AT=134217728
TOTAL_BYTES=$((CHUNK * TOTAL))
ID=""
LAST_EXIT_CODE=""

PROBE_STATE=$(mktemp -d "${TMPDIR:-/tmp}/probe.XXXXXX") || exit 1

cleanup() {
  local status=$?
  local rec_id="" vol="" cleanup_failed=0
  if [ -s "$PROBE_STATE/container-id" ]; then
    rec_id=$(cat "$PROBE_STATE/container-id")
    if docker inspect -f '{{.Id}}' "$rec_id" >/dev/null 2>&1; then
      if docker rm -f "$rec_id" >/dev/null 2>&1; then
        echo "container: removed by recorded id"
      else
        echo "container: removal by recorded id FAILED"
        cleanup_failed=1
      fi
    else
      echo "container: already gone"
    fi
  else
    echo "container: no matching record, nothing removed"
  fi
  if [ -s "$PROBE_STATE/volume" ]; then
    vol=$(cat "$PROBE_STATE/volume")
    if docker volume rm "$vol" >/dev/null 2>&1; then
      echo "volume: removed by recorded name"
    else
      echo "volume: removal by recorded name FAILED"
      cleanup_failed=1
    fi
  fi
  case "$(basename "$PROBE_STATE")" in
    probe.*) rm -rf "$PROBE_STATE" ;;
  esac
  if [ "$status" -eq 0 ] && [ "$cleanup_failed" -eq 1 ]; then
    status=1
  fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  echo "FAILED: $1"
  exit 1
}

load_above_20() {
  local int=${1%%.*} frac=${1#*.}
  [ "$int" -gt 20 ] && return 0
  [ "$int" -eq 20 ] && [ "$((10#$frac))" -gt 0 ] && return 0
  return 1
}

load_gate() {
  local label=$1 load
  read -r load _ < /proc/loadavg
  if load_above_20 "$load"; then
    fail "load above 20 ($load), not starting: $label"
  fi
}

in_container() {
  docker exec "$ID" "$@"
}

state_of() {
  docker inspect -f '{{.State.Status}}' "$ID"
}

wait_state() {
  local want=$1 round=0
  while [ "$round" -lt 100 ]; do
    [ "$(state_of)" = "$want" ] && return 0
    sleep 0.1
    round=$((round + 1))
  done
  fail "container did not reach state $want"
}

kill_container() {
  docker kill "$ID" >/dev/null || fail "docker kill failed"
  wait_state exited
  LAST_EXIT_CODE=$(docker inspect -f '{{.State.ExitCode}}' "$ID") || fail "docker inspect of the exit code failed"
  [ "$LAST_EXIT_CODE" = 137 ] || fail "container exit code is $LAST_EXIT_CODE, expected 137"
}

start_container() {
  docker start "$ID" >/dev/null || fail "docker start failed"
  wait_state running
}

sha_of() {
  in_container sha256sum "$1" | cut -d' ' -f1
}

writer_loop() {
  local total=$1 target=$2 final=$3 mode=$4 loop
  loop="i=0; while [ \$i -lt $total ]; do head -c $CHUNK /dev/zero >> $target; sleep 0.02; i=\$((i+1)); done"
  if [ "$mode" = temp ]; then
    loop="$loop; sync $target && mv $target $final"
  fi
  printf '%s' "$loop"
}

wait_for_size() {
  local target=$1 round=0 size
  while [ "$round" -lt 600 ]; do
    size=$(in_container stat -c %s "$target" 2>/dev/null)
    if [ -n "$size" ] && [ "$size" -ge "$KILL_AT" ]; then
      echo "$size"
      return 0
    fi
    sleep 0.1
    round=$((round + 1))
  done
  return 1
}

report_direct() {
  local final=$1 seen=$2 size complete=no
  if ! in_container test -e "$final"; then
    echo "write straight to the final name, killed after at least $KILL_AT bytes: final name exists: no"
    fail "the final name is absent, the probe expects the partial file"
  fi
  size=$(in_container stat -c %s "$final")
  [ "$size" -ge "$TOTAL_BYTES" ] && complete=yes
  echo "write straight to the final name, killed after at least $KILL_AT bytes: final name exists: yes, size $size bytes of $TOTAL_BYTES, complete: $complete"
  [ "$size" -ge "$seen" ] || fail "the size after the kill is smaller than the size seen before it"
  [ "$complete" = no ] || fail "the writer finished before the kill"
}

report_temp() {
  local final=$1 target=$2 seen=$3 size
  if in_container test -e "$final"; then
    echo "write through a temporary name, killed after at least $KILL_AT bytes: final name exists: yes"
    fail "the final name exists after the kill"
  fi
  in_container test -e "$target" || fail "the temporary name is gone"
  size=$(in_container stat -c %s "$target")
  echo "write through a temporary name, killed after at least $KILL_AT bytes: final name exists: no, temporary name left: yes, size $size bytes"
  [ "$size" -ge "$seen" ] || fail "the size after the kill is smaller than the size seen before it"
}

mid_write() {
  local mode=$1 final target seen
  case "$mode" in
    direct) final=/data/direct.bin; target=$final ;;
    temp) final=/data/renamed.bin; target="$final.tmp" ;;
    *) fail "unknown mode: $mode" ;;
  esac
  docker exec -d "$ID" sh -c "$(writer_loop "$TOTAL" "$target" "$final" "$mode")" || fail "could not start the writer"
  seen=$(wait_for_size "$target") || fail "the writer never reached $KILL_AT bytes"
  kill_container
  start_container
  if [ "$mode" = direct ]; then
    report_direct "$final" "$seen"
  else
    report_temp "$final" "$target" "$seen"
  fi
  in_container rm -f "$final" "$target"
}

control_run() {
  local expected actual
  docker exec "$ID" sh -c "$(writer_loop 16 /data/control.bin.tmp /data/control.bin temp)" || fail "control writer failed"
  in_container test -e /data/control.bin || fail "control: the final name is missing"
  expected=$(head -c $((16 * CHUNK)) /dev/zero | sha256sum | cut -d' ' -f1)
  actual=$(sha_of /data/control.bin)
  if [ "$actual" = "$expected" ]; then
    echo "write through a temporary name, not killed: final name exists: yes, sha-256 equals the expected one: yes"
  else
    echo "write through a temporary name, not killed: final name exists: yes, sha-256 equals the expected one: no"
    fail "control file does not match the expected content"
  fi
  in_container rm -f /data/control.bin /data/control.bin.tmp
}

load_gate "start the probe"
if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then
  docker pull "$IMAGE" >/dev/null || fail "image is not available"
fi

echo "### probe: volume"
echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "docker: $(docker --version)"
echo "image: $IMAGE"
echo "image id: $(docker image inspect --format '{{.Id}}' "$IMAGE")"

printf '%s\n' "$VOLUME" > "$PROBE_STATE/volume"
docker volume create "$VOLUME" >/dev/null || fail "volume create failed"
echo "volume created: named volume, empty"

fresh_out=$(docker run --rm --user 10001:10001 -v "$VOLUME:/data" "$IMAGE" sh -c 'touch /data/probe-fresh 2>&1' 2>&1)
code=$?
if [ "$code" -eq 1 ] && [[ "$fresh_out" == *"Permission denied"* ]]; then
  echo "fresh volume, write as user 10001: refused (exit $code)"
elif [ "$code" -eq 0 ]; then
  fail "a fresh volume accepted a write from user 10001"
else
  fail "unexpected result of the write on a fresh volume: exit $code: $fresh_out"
fi
docker run --rm --user 0:0 -v "$VOLUME:/data" "$IMAGE" chown 10001:10001 /data || fail "chown of the volume failed"
echo "volume prepared: /data owned by 10001:10001"

ID=$(docker run -d --user 10001:10001 -v "$VOLUME:/data" "$IMAGE" sleep infinity) || fail "container start failed"
printf '%s\n' "$ID" > "$PROBE_STATE/container-id"
echo "container: started, id recorded"
uid=$(in_container id -u)
echo "user in container: uid $uid"
[ "$uid" != 0 ] || fail "the container runs as root"

echo "### A. a file written, the container killed, the container started again"
WRITTEN_SHA=$(in_container sh -c 'head -c 33554432 /dev/urandom | tee /data/a.bin.tmp | sha256sum' | cut -d' ' -f1)
[ -n "$WRITTEN_SHA" ] || fail "no sha-256 from the write stream"
in_container sh -c 'sync /data/a.bin.tmp && mv /data/a.bin.tmp /data/a.bin' || fail "sync or rename failed"
SIZE=$(in_container stat -c %s /data/a.bin)
echo "written: $SIZE bytes, sha-256 $WRITTEN_SHA"
kill_container
echo "container killed with SIGKILL, state: $(state_of), exit code $LAST_EXIT_CODE"
start_container
echo "container started again, state: $(state_of)"
READ_SHA=$(sha_of /data/a.bin)
echo "read back after restart: sha-256 $READ_SHA"
if [ "$READ_SHA" = "$WRITTEN_SHA" ]; then
  echo "sha-256 read back equals the one written: yes"
else
  echo "sha-256 read back equals the one written: no"
  fail "the file changed across the kill"
fi

echo "### B. a writer killed in the middle of a write"
mid_write direct
mid_write temp
control_run

echo "### C. mutation"
echo "mutant: the write straight to the final name left a partial file at the final name"
echo "guard: the write through a temporary name left nothing at the final name"

echo "### result: every check passed"
exit 0
