#!/usr/bin/env bash
# Probe: sse-resume. Polling the status resource against a Server-Sent Events stream with an event log:
# dropped connections, a restart of the server process on a durable log, a mutation that ignores Last-Event-ID,
# and requests and delay per job for both. Needs only Node. Takes about two minutes.
# The servers it starts are child processes whose pid and start time are recorded at spawn; they are stopped only
# by that record. Refuses to start the timed part while the load average is above 20 (waits up to 10 minutes).
set -u
cd "$(dirname "$0")"

fail() { echo "FAILED: $1"; exit 1; }

load_gate() {
  local label="$1" load rounds=0
  read -r load _ < /proc/loadavg
  echo "load: $load"
  while awk -v l="$load" 'BEGIN { exit !(l > 20) }'; do
    if [ "$rounds" -ge 60 ]; then
      echo "WARNING: load stayed above 20 for 10 minutes before: $label (timings below are load-affected)"
      break
    fi
    echo "load above 20, waiting 10s before: $label"
    sleep 10
    read -r load _ < /proc/loadavg
    rounds=$((rounds + 1))
  done
  return 0
}

echo "### probe: sse-resume"
echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "node: $(node -v)"
load_gate "probe"
node probe.mjs > "${TMPDIR:-/tmp}/sse-resume.$$.out" 2>&1
code=$?
cat "${TMPDIR:-/tmp}/sse-resume.$$.out"
rm -f "${TMPDIR:-/tmp}/sse-resume.$$.out"
[ "$code" -eq 0 ] || fail "probe.mjs exited $code"

echo "### result: every step exited 0"
exit 0
