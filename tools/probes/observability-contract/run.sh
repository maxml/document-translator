#!/usr/bin/env bash
# Probe for record 0015: a minimal service with the observability contract (one trace id on the request, the queued
# job and the handler's log lines; health endpoints; metrics in the open text format) next to the memory and start time
# that a monitoring stack added to compose would cost. Needs node and docker. With --mutation the trace id is not
# stored on the queued job, and the run must fail on the handler's log lines. Output goes to stdout and to output/.
# Refuses to start when the load average is above 20.

set -u
set -o pipefail

cd "$(dirname "$0")" || exit 1

read -r load _ < /proc/loadavg
if [ "${load%%.*}" -ge 20 ]; then
  echo "FAILED: load above 20 ($load), not starting"
  exit 1
fi

mkdir -p output
if [ "${1:-}" = "--mutation" ]; then
  export DROP_TRACE_ON_QUEUE=1
  target=output/mutation-drop-trace.txt
else
  target=output/run-output.txt
fi

node measure.mjs "$@" 2>&1 | tee "$target"
exit "${PIPESTATUS[0]}"
