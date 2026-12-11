#!/usr/bin/env bash
# Closed model against open model during a 3 second server stall.
# Needs: node, docker (the k6 image is pulled once), curl. Talks to 127.0.0.1 only.
# Every container is stopped by the id docker printed; the mock service by its pid, after its start time was checked.
set -u
here=$(cd "$(dirname "$0")" && pwd)
K6_IMAGE=${K6_IMAGE:-grafana/k6:2.4.0}
PORT=${PORT:-3217}
work=$(mktemp -d)

proc_start() { sed 's/.*) //' "/proc/$1/stat" 2>/dev/null | cut -d' ' -f20; }

node "$here/src/mock.mjs" "$PORT" >"$work/mock.log" 2>&1 &
mock_pid=$!
mock_start=$(proc_start "$mock_pid")
cid=""

cleanup() {
  if [ -n "$cid" ]; then docker rm -f "$cid" >/dev/null 2>&1; fi
  if [ -n "$mock_start" ] && [ "$(proc_start "$mock_pid")" = "$mock_start" ]; then
    kill "$mock_pid" 2>/dev/null
    wait "$mock_pid" 2>/dev/null
  fi
  rm -rf "$work"
}
trap cleanup EXIT

for _ in $(seq 1 50); do
  grep -q listening "$work/mock.log" && break
  sleep 0.1
done
grep -q listening "$work/mock.log" || { echo "mock service did not start"; cat "$work/mock.log"; exit 1; }

# one k6 run: MODEL, MAXVUS, output file. The stall is injected 5 s after the container starts.
run_k6() {
  local model=$1 maxvus=$2 out=$3
  cid=$(docker run -d --network host -v "$here/src/scenario.js":/s.js:ro \
    -e MODEL="$model" -e MAXVUS="$maxvus" -e BASE="http://127.0.0.1:$PORT" "$K6_IMAGE" run --quiet /s.js) || return 1
  ( sleep 5; curl -s --max-time 5 -X POST "http://127.0.0.1:$PORT/admin/stall?ms=3000" >/dev/null ) &
  local inj=$!
  timeout 120 docker wait "$cid" >/dev/null
  wait "$inj"
  docker logs "$cid" >"$out" 2>&1
  docker rm -f "$cid" >/dev/null
  cid=""
}

run_k6 closed 5 "$work/closed.log" || exit 1
run_k6 open 400 "$work/open.log" || exit 1
run_k6 open 10 "$work/open-small.log" || exit 1

node "$here/src/report.mjs" "$work/closed.log" "$work/open.log" "$work/open-small.log"
