#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# Records how the engine reacts to bad input files and which translator it
# picks when none is selected. Exit codes and messages are observations only.

OUT="$OUT_DIR/bad-input.txt"

clean_log() {
  sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$RUNS_DIR/$1/engine.log" 2>/dev/null || true
}

rc_of() {
  local r
  r=$(sed -n '/rc=/{s/.*rc=\([0-9-]*\).*/\1/;p;q}' "$RUNS_DIR/$1/result.txt" 2>/dev/null || true)
  echo "${r:-unknown}"
}

count_pdfs() {
  local n=0 f
  for f in "$RUNS_DIR/$1"/*.pdf; do
    if [ -f "$f" ]; then n=$((n + 1)); fi
  done
  echo "$n"
}

message() {
  local c l
  c=$(clean_log "$1")
  l=$(printf '%s\n' "$c" | awk '/Error details: / && !seen {print; seen=1}' || true)
  if [ -n "$l" ]; then
    l=$(printf '%s\n' "${l#*Error details: }" | sed -E 's/ {2,}.*$//')
  else
    l=$(printf '%s\n' "$c" | awk 'tolower($0) ~ /mupdf error|cannot|failed to|encrypted|invalid/ && !seen {print; seen=1}' || true)
    l=$(printf '%s\n' "$l" | sed -E 's/^\[[^]]*\] *//; s/^ *(ERROR|WARNING|INFO) *//; s/ {2,}.*$//')
  fi
  l=$(printf '%s\n' "$l" | tr -s '[:space:]' ' ' | sed 's/^ *//; s/ *$//' \
    | cut -c1-110 | LC_ALL=C tr -cd '\40-\176')
  echo "${l:-none}"
}

emit() {
  printf '%s\n' "$*" | tee -a "$OUT"
}

wait_load
ensure_images
mkdir -p "$OUT_DIR"
: > "$OUT"

net=$(new_network bad-input internal)
start_translator "$net" > /dev/null
eng=$(start_engine "$net")

files="zero.pdf not-a-pdf.pdf truncated.pdf user-password.pdf owner-password.pdf"
for f in $files; do
  engine_run "$eng" "bad-${f%.pdf}" "/fixtures/bad/$f"
done
claim_runs "$eng"

for f in $files; do
  label="bad-${f%.pdf}"
  emit "input=$f exit_code=$(rc_of "$label") output_files=$(count_pdfs "$label") message=$(message "$label")"
done

engine_run_default "$eng" default-translator /fixtures/tiny.pdf
claim_runs "$eng"

dlog=$(clean_log default-translator)
name=$(printf '%s\n' "$dlog" | sed -n '/Using translation engine: /{s/.*Using translation engine: *//;s/[[:space:]].*//;p}' | awk '!seen {print; seen=1}' \
  | LC_ALL=C tr -cd '\40-\176')
warn=$(printf '%s\n' "$dlog" | sed -n '/No translation engine selected, /{s/.*No translation engine selected, //;s/  .*$//;p}' | awk '!seen {print; seen=1}' \
  | LC_ALL=C tr -cd '\40-\176' | sed 's/^ *//; s/ *$//')

emit "default_translator=${name:-unknown}"
emit "default_translator_warning=${warn:-none}"
emit "default_run_exit_code=$(rc_of default-translator)"
emit "default_run_network=internal"
emit "default_run_output_files=$(count_pdfs default-translator)"

for n in zero not-a-pdf truncated user-password owner-password; do
  require_row "$OUT" "^input=${n//./\\.}\\.pdf "
done
require_row "$OUT" '^default_translator='
require_row "$OUT" '^default_run_exit_code='
ascii_only "$OUT"
log "bad-input probe done"
