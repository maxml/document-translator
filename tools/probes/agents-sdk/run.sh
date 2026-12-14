#!/usr/bin/env bash
# Probe: the JavaScript Agents SDK driven through a model we supply (probe.mjs), and what each runtime option adds
# to the stack (the install size of the JavaScript package against the Python package in a throwaway virtual
# environment). Starts no server and no container. Output goes to stdout only.

set -u
set -o pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d "${TMPDIR:-/tmp}/agents-sdk.XXXXXX") || exit 1

fail() { echo "FAILED: $1"; exit 1; }

cleanup() {
  local status=$?
  case "$(basename "$WORK")" in agents-sdk.*) rm -rf "$WORK" ;; esac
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

echo "== A. the run through a supplied model"
node probe.mjs
RUN_STATUS=$?
echo "probe exit code: $RUN_STATUS"

echo "== B. what each option adds to the stack"
JS_KB=$(du -sk node_modules | cut -f1)
echo "javascript option: new runtimes added to the stack: 0 (the worker already runs on Node)"
echo "javascript option: install size of @openai/agents and its dependencies: ${JS_KB} KiB"
if command -v python3 >/dev/null 2>&1 && python3 -m venv "$WORK/venv" >/dev/null 2>&1; then
  if "$WORK/venv/bin/pip" install --quiet --disable-pip-version-check openai-agents >"$WORK/pip.log" 2>&1; then
    PY_VERSION=$("$WORK/venv/bin/python" -c "import importlib.metadata as m; print(m.version('openai-agents'))")
    PY_KB=$(du -sk "$WORK/venv/lib" | cut -f1)
    echo "python option: runtimes added to the stack: 1 (a Python interpreter, $("$WORK/venv/bin/python" --version 2>&1)) plus a second worker image"
    echo "python option: openai-agents version installed: $PY_VERSION"
    echo "python option: install size of openai-agents and its dependencies: ${PY_KB} KiB"
  else
    echo "python option: install of openai-agents failed, size not measured"
  fi
else
  echo "python option: no python3 with venv on this machine, size not measured"
fi

exit "$RUN_STATUS"
