#!/usr/bin/env bash
# Probe: sessions. How many seconds is a request still accepted after the account is blocked and after sign-out,
# for the server-side session of packages/auth (the repository's code, bundled; the database is an in-memory shim)
# and for a short-lived signed token (a model written in this probe). No container and no database are started.
# Takes about one minute. Waits (up to 10 minutes) while the load average is above 20 before the timed part.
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

echo "### probe: sessions"
echo "date: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "node: $(node -v)"

load_gate "npm ci"
npm ci --no-audit --no-fund --silent || fail "npm ci"

load_gate "probe"
node probe.mjs || fail "probe.mjs"

echo "### result: every step exited 0"
exit 0
