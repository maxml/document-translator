#!/usr/bin/env bash
# Probe: the guarded MCP endpoint driven by the official client library, once per protocol era.
# Starts one server (recorded by process id and start time), runs client.mjs, stops only the recorded process.
# Output goes to stdout only. Needs Node and npm; installs its own dependencies in this folder.

set -u
set -o pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
STATE=$(mktemp -d "${TMPDIR:-/tmp}/mcp-guard.XXXXXX") || exit 1
SERVER_PID=""
SERVER_START=""

fail() { echo "FAILED: $1"; exit 1; }

start_time_of() { awk '{print $22}' "/proc/$1/stat" 2>/dev/null; }

cleanup() {
  local status=$?
  if [ -n "$SERVER_PID" ]; then
    if [ "$(start_time_of "$SERVER_PID")" = "$SERVER_START" ] && [ -n "$SERVER_START" ]; then
      kill "$SERVER_PID" 2>/dev/null && echo "server: stopped by recorded pid and start time"
    else
      echo "server: record does not match a running process, nothing stopped"
    fi
  fi
  case "$(basename "$STATE")" in mcp-guard.*) rm -rf "$STATE" ;; esac
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

read -r LOAD _ < /proc/loadavg
case "${LOAD%%.*}" in
  ''|*[!0-9]*) fail "cannot read the load average" ;;
esac
if [ "${LOAD%%.*}" -ge 20 ]; then fail "load average $LOAD is not under 20, not starting"; fi
echo "load average at start: $LOAD"
echo "node $(node --version)"

cd "$HERE" || exit 1
npm install --no-audit --no-fund --silent >/dev/null 2>&1 || fail "npm install"

node -r @swc-node/register server.ts "$STATE/state.json" >"$STATE/server.log" 2>&1 &
SERVER_PID=$!
SERVER_START=$(start_time_of "$SERVER_PID")
for _ in $(seq 60); do
  [ -s "$STATE/state.json" ] && break
  kill -0 "$SERVER_PID" 2>/dev/null || { cat "$STATE/server.log"; fail "server did not start"; }
  sleep 1
done
[ -s "$STATE/state.json" ] || fail "server did not write its state in 60 seconds"
echo "server: started"

node client.mjs "$STATE/state.json"
CLIENT_STATUS=$?
echo "client exit code: $CLIENT_STATUS"
exit "$CLIENT_STATUS"
