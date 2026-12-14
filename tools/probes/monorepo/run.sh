#!/usr/bin/env bash
# Probe for record 0012: the same three-package workspace (core, util, app) under Nx, plain npm workspaces and
# Turborepo. Prints per option whether a forbidden import fails a check, how many packages are tested after a change to
# the leaf package, and the time of a second build with nothing changed. Workspaces are created and installed under
# work/ in this folder. With --without-rule the boundary rule is removed from the Nx option (the mutation: the
# forbidden import row must turn to "no"). Output goes to stdout and to output/. Refuses to start when the load average
# is above 20. No process is left running: every command runs to its end.

set -u
set -o pipefail

cd "$(dirname "$0")" || exit 1

read -r load _ < /proc/loadavg
if [ "${load%%.*}" -ge 20 ]; then
  echo "FAILED: load above 20 ($load), not starting"
  exit 1
fi

mkdir -p output
if [ "${1:-}" = "--without-rule" ]; then
  target=output/mutation-without-rule.txt
else
  target=output/run-output.txt
fi

{
  echo "package versions are the exact pins of measure.mjs (registry read $(date +%F))"
  node measure.mjs "$@"
} 2>&1 | tee "$target"
exit "${PIPESTATUS[0]}"
