#!/usr/bin/env bash
# Probe for record 0001: the same MCP server behind a bearer token guard on the Fastify, Express and Node adapters,
# driven by the same client. One client output file per adapter in output/, compared byte for byte.
# The server children are stopped by the pid and start time recorded when they were started.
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
  fail "load above 20 ($load), not starting; set PROBE_ACCEPT_LOAD=yes to run anyway (the run is three small servers and takes under a minute)"
fi

if [ ! -d node_modules ]; then
  npm ci --no-audit --no-fund >/dev/null 2>npm-install.err || fail "npm ci failed, see npm-install.err"
  rm -f npm-install.err
fi

mkdir -p output
rm -f output/client-*.txt
port=$((19100 + $$ % 500))

start_time_of() {
  awk '{ sub(/^.*\) /, "", $0); split($0, f, " "); print f[20] }' "/proc/$1/stat"
}

for adapter in fastify express node; do
  port=$((port + 1))
  node -e "
    const { fork } = require('node:child_process');
    const child = fork('server.js', ['$adapter', '$port'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    child.on('message', () => process.stdout.write(child.pid + '\n'));
    child.on('exit', (code) => process.exit(code ?? 1));
    process.on('SIGTERM', () => child.kill('SIGTERM'));
  " > "output/.pid-$adapter" &
  runner=$!
  runner_start=$(start_time_of "$runner")
  round=0
  while [ ! -s "output/.pid-$adapter" ] && [ "$round" -lt 200 ]; do
    sleep 0.1
    round=$((round + 1))
  done
  [ -s "output/.pid-$adapter" ] || { kill "$runner" 2>/dev/null; fail "the $adapter server did not start"; }
  node client.js "$port" > "output/client-$adapter.txt"
  client_status=$?
  # Stop only the runner recorded above, if it is still the process that was started.
  if [ "$(start_time_of "$runner" 2>/dev/null)" = "$runner_start" ]; then
    kill -TERM "$runner"
    wait "$runner" 2>/dev/null
  fi
  rm -f "output/.pid-$adapter"
  [ "$client_status" -eq 0 ] || fail "the client failed on the $adapter adapter"
done

if cmp -s output/client-fastify.txt output/client-express.txt && cmp -s output/client-fastify.txt output/client-node.txt; then
  echo "client outputs identical: 3 of 3" | tee output/comparison.txt
else
  echo "client outputs differ:" | tee output/comparison.txt
  diff output/client-fastify.txt output/client-express.txt
  diff output/client-fastify.txt output/client-node.txt
  exit 1
fi
