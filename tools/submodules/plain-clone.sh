#!/usr/bin/env bash
# Prove that a plain clone (no --recurse-submodules) starts the whole stack.
# Usage: tools/submodules/plain-clone.sh [--no-env]
# Environment: SOURCE (repository to clone), PORT_BASE (default 24000).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SOURCE="${SOURCE:-$(git -C "$HERE" rev-parse --show-toplevel)}"
PORT_BASE="${PORT_BASE:-24000}"

# Temporary workspace and a unique compose project name.
TMP="$(mktemp -d)"
PROJECT="dt-plain-$$"

cleanup() {
  # Stop only the project created by this script, inside its own clone.
  if [ -d "$TMP/clone" ]; then
    (cd "$TMP/clone" && docker compose -p "$PROJECT" down --volumes --remove-orphans --rmi local) || true
  fi
  # Remove only our own temporary directory.
  case "$TMP" in
    /tmp/?*|"${TMPDIR:-/tmp}"/?*) rm -rf "$TMP" ;;
  esac
}
trap cleanup EXIT

# Plain clone: submodules must stay uninitialized.
git clone --quiet "$SOURCE" "$TMP/clone"
SUB="$TMP/clone/vendor/pdf-engine"
if [ ! -d "$SUB" ]; then
  echo "plain-clone: vendor/pdf-engine is missing in the clone" >&2
  exit 1
fi
if [ -n "$(find "$SUB" -mindepth 1 | head -1)" ]; then
  echo "plain-clone: the submodule directory is not empty, this is not a plain clone" >&2
  exit 1
fi

cd "$TMP/clone"
if [ "${1:-}" != "--no-env" ]; then
  cp .env.example .env
fi

# Default ports, only for variables that are not already set.
: "${API_PORT:=$((PORT_BASE+0))}"
: "${WEB_PORT:=$((PORT_BASE+1))}"
: "${ADMIN_PORT:=$((PORT_BASE+2))}"
: "${STORYBOOK_PORT:=$((PORT_BASE+3))}"
export API_PORT WEB_PORT ADMIN_PORT STORYBOOK_PORT

if ! docker compose -p "$PROJECT" up --build --wait; then
  echo "plain-clone: docker compose up failed, last log lines:" >&2
  docker compose -p "$PROJECT" logs --no-color | tail -n 40 >&2
  exit 1
fi

# Node program: list services and verify their states.
JS=$(cat <<'EOF'
const input = require("fs").readFileSync(0, "utf8").trim();
const rows = input.startsWith("[")
  ? JSON.parse(input)
  : input.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
rows.sort((a, b) => (a.Service < b.Service ? -1 : a.Service > b.Service ? 1 : 0));
const fs = require("fs");
const oneShot = new Set();
let files = [];
try {
  files = fs.readdirSync("compose").filter((f) => /\.ya?ml$/.test(f)).sort();
} catch (e) {}
for (const f of files) {
  let inServices = false;
  let current = null;
  for (const l of fs.readFileSync("compose/" + f, "utf8").split(/\r?\n/)) {
    if (/^services:\s*$/.test(l)) { inServices = true; current = null; continue; }
    if (/^[^\s#]/.test(l)) { inServices = false; current = null; continue; }
    const m = /^  ([A-Za-z0-9_-]+):\s*$/.exec(l);
    if (inServices && m) current = m[1];
    if (inServices && current && /health\.probe['"]?\s*[:=]\s*['"]?one-shot/.test(l)) oneShot.add(current);
  }
}
let bad = 0;
for (const r of rows) {
  const line = `${r.Service} ${r.State} ${r.Health || "-"} ${r.ExitCode}`;
  console.log(line);
  const ok = (r.State === "running" && r.Health === "healthy") ||
    (oneShot.has(r.Service) && r.State === "exited" && /^0$/.test(String(r.ExitCode)));
  if (!ok) {
    console.error(line);
    bad = 1;
  }
}
const exp = (process.env.EXPECTED_SERVICES || "").split(",").map((s) => s.trim()).filter(Boolean);
if (exp.length) {
  const seen = new Set(rows.map((r) => r.Service));
  for (const s of exp) if (!seen.has(s)) { console.error("missing: " + s); bad = 1; }
  for (const s of seen) if (!exp.includes(s)) { console.error("unexpected: " + s); bad = 1; }
}
process.exit(bad);
EOF
)

# Print the services and check them (pipefail + set -e abort on failure).
# Compare the running set with the services the compose files declare.
EXPECTED_SERVICES="$(docker compose -p "$PROJECT" config --services | sort | paste -sd, -)"
export EXPECTED_SERVICES
docker compose -p "$PROJECT" ps --all --format json | node -e "$JS"
echo "plain-clone: ok"
