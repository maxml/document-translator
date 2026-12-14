#!/usr/bin/env bash
# Probe for record 0001: upload attacks against the three NestJS adapters in several profiles.
#   tools/probes/http-adapter/run.sh            the attack run, output/run-output.txt
#   tools/probes/http-adapter/run.sh --depth    the depth run (Fastify against Express), output/depth-output.txt
# Needs Node and npm, and network access for `npm ci` on the first run. The server children are stopped by the pid
# and start time that run.js recorded when it started them.
set -u
cd "$(dirname "$0")" || exit 1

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

read -r load _ < /proc/loadavg
if load_above_20 "$load" && [ "${PROBE_ACCEPT_LOAD:-}" != "yes" ]; then
  fail "load above 20 ($load), not starting; set PROBE_ACCEPT_LOAD=yes to run anyway (every timing line carries its load)"
fi

mode=attacks
case "${1:-}" in
  "") ;;
  --depth) mode=depth ;;
  *) fail "unknown argument $1" ;;
esac

if [ ! -d node_modules ]; then
  npm ci --no-audit --no-fund >/dev/null 2>npm-install.err || fail "npm ci failed, see npm-install.err"
  rm -f npm-install.err
fi

mkdir -p output
if [ "$mode" = depth ]; then
  node depth/rows.js | tee output/depth-output.txt
else
  node run.js | tee output/run-output.txt
fi
status=${PIPESTATUS[0]}
[ "$status" -eq 0 ] || fail "the run exited with $status"
