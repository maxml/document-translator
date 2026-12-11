#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

OUT="$OUT_DIR/bad-input.txt"
mkdir -p "$OUT_DIR"
: > "$OUT"

strip_ansi() { sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$1" 2>/dev/null || true; }
count_pdfs() {
  local f n=0
  for f in "$RUNS_DIR/$1"/*.pdf; do [ -e "$f" ] && n=$((n + 1)); done
  echo "$n"
}
get_rc() {
  local f="$RUNS_DIR/$1/result.txt"
  [ -f "$f" ] || { echo unknown; return 0; }
  awk '{for (i = 1; i <= NF; i++) if ($i ~ /^rc=/) {sub(/^rc=/, "", $i); print $i; exit}}' "$f"
}
first_message() {
  local line
  line=$(strip_ansi "$RUNS_DIR/$1/engine.log" | grep -i -m1 -E 'cannot|failed|error|encrypted|closed|invalid|no paragraphs|empty' || true)
  line=$(printf '%s' "$line" | LC_ALL=C sed 's/[[:space:]]\+/ /g; s/^ //; s/ $//; s/^\(.\{110\}\).*/\1/' | LC_ALL=C tr -cd '\40-\176')
  echo "${line:-none}"
}

wait_load
ensure_images
net=$(new_network bad-input internal)
start_translator "$net" > /dev/null
eng=$(start_engine "$net")

files=(zero not-a-pdf truncated user-password owner-password)
for n in "${files[@]}"; do
  engine_run "$eng" "bad-$n" "/fixtures/bad/$n.pdf"
done
claim_runs "$eng"
for n in "${files[@]}"; do
  printf 'input=%s.pdf exit_code=%s output_files=%s message=%s\n' "$n" "$(get_rc "bad-$n")" "$(count_pdfs "bad-$n")" "$(first_message "bad-$n")" | tee -a "$OUT"
done

engine_run_default "$eng" default-translator /fixtures/tiny.pdf
claim_runs "$eng"
name=$(strip_ansi "$RUNS_DIR/default-translator/engine.log" | grep -m1 'Using translation engine:' | sed 's/.*Using translation engine:[[:space:]]*//' | awk '{print $1}' || true)
{
  echo "default_translator=${name:-unknown}"
  echo "default_run_exit_code=$(get_rc default-translator)"
  echo "default_run_network=internal"
  echo "default_run_output_files=$(count_pdfs default-translator)"
} | tee -a "$OUT"

for n in "${files[@]}"; do
  require_row "$OUT" "^input=${n}\\.pdf "
done
require_row "$OUT" '^default_translator='
require_row "$OUT" '^default_run_exit_code='
ascii_only "$OUT"
