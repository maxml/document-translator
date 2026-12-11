#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
exec > >(tee "$OUT_DIR/ranges.txt")
: "${UID_GID:=$(id -u):$(id -g)}"
shopt -s nullglob
pages_of() {
  pdfinfo "$1" | awk '/^Pages:/ {print $2}'
}
requests_of() {
  local file="$RUNS_DIR/$1/requests.jsonl"
  if [[ ! -f "$file" ]]; then
    printf '0\n'
    return
  fi
  grep -c '"event": "start"' "$file" || true
}
result_field() {
  awk -v key="$2" '{for (i = 1; i <= NF; i++) if ($i ~ "^" key "=") {sub(/^[^=]*=/, "", $i); print $i}}' "$RUNS_DIR/$1/result.txt"
}
N=$(pages_of "$FIXTURES/paper.pdf" 2>/dev/null || true)
if [[ ! "$N" =~ ^[0-9]+$ ]] || ((N < 6)); then
  log "ranges: input has too few pages (N=${N})"
  exit 1
fi
size=$(((N + 2) / 3))
ranges=("1-${size}" "$((size + 1))-$((2 * size))" "$((2 * size + 1))-${N}")
printf 'ranges: input_pages=%s ranges=%s,%s,%s\n' "$N" "${ranges[0]}" "${ranges[1]}" "${ranges[2]}"
net=$(new_network ranges internal)
start_translator "$net" >/dev/null
eng=$(start_engine "$net")
wait_load
engine_run "$eng" whole /fixtures/paper.pdf
claim_runs "$eng"
whole_rc=$(result_field whole rc)
whole_seconds=$(result_field whole seconds)
whole_pdfs=("$RUNS_DIR"/whole/*.mono.pdf)
whole_pdf=${whole_pdfs[0]}
printf 'whole: rc=%s pages=%s seconds=%s\n' "$whole_rc" "$(pages_of "$whole_pdf")" "$whole_seconds"
for r in "${ranges[@]}"; do
  wait_load
  engine_run "$eng" "range-$r" /fixtures/paper.pdf --pages "$r" --only-include-translated-page
done
claim_runs "$eng"
merge_inputs=()
seconds_list=()
for r in "${ranges[@]}"; do
  label="range-$r"
  pdfs=("$RUNS_DIR/$label"/*.mono.pdf)
  pdf=${pdfs[0]}
  rc=$(result_field "$label" rc)
  seconds=$(result_field "$label" seconds)
  seconds_list+=("$seconds")
  merge_inputs+=("/runs/$label/$(basename "$pdf")")
  printf 'range %s: rc=%s pages=%s seconds=%s\n' "$r" "$rc" "$(pages_of "$pdf")" "$seconds"
done
docker exec "$eng" python /helpers/merge_pdfs.py /runs/merged.mono.pdf "${merge_inputs[@]}"
claim_runs "$eng"
printf 'merged ranges: pages=%s\n' "$(pages_of "$RUNS_DIR/merged.mono.pdf")"
sum=$(printf '%s\n' "${seconds_list[@]}" | awk '{s += $1} END {print s}')
printf 'sum of range seconds=%s whole seconds=%s\n' "$sum" "$whole_seconds"
compare_rc=0
node "$HELPERS/compare-pdfs.mjs" whole "$whole_pdf" merged "$RUNS_DIR/merged.mono.pdf" || compare_rc=$?
wait_load
engine_run "$eng" range-noflag /fixtures/paper.pdf --pages "${ranges[1]}"
claim_runs "$eng"
noflag_pdfs=("$RUNS_DIR"/range-noflag/*.mono.pdf)
noflag_pdf=${noflag_pdfs[0]}
noflag_pages=$(pages_of "$noflag_pdf")
translated=0
for ((p = 1; p <= noflag_pages; p++)); do
  hits=$(pdftotext -f "$p" -l "$p" "$noflag_pdf" - | LC_ALL=C.UTF-8 grep -c -P '[\x{0400}-\x{04FF}]' || true)
  if ((hits > 0)); then
    translated=$((translated + 1))
  fi
done
printf 'without_only_include_translated_page: pages=%s translated_pages=%s\n' "$noflag_pages" "$translated"
printf 'untranslated_pages_in_output=%s\n' "$((noflag_pages - translated))"
ek=$(start_engine "$net")
wait_load
engine_run "$ek" killed /fixtures/paper.pdf --pages "${ranges[1]}" --only-include-translated-page &
pid=$!
reached=no
for ((poll = 0; poll < 300; poll++)); do
  if ! kill -0 "$pid" 2>/dev/null; then
    printf 'killed: run_finished_before_kill=yes\n'
    wait "$pid" || true
    log "killed run finished before the kill"
    exit 1
  fi
  if (( $(requests_of killed) >= 10 )); then
    reached=yes
    break
  fi
  sleep 1
done
if [[ "$reached" != yes ]]; then
  log "killed run did not reach 10 translator starts after 300 polls"
  docker kill "$ek" >/dev/null 2>&1 || true
  wait "$pid" || true
  exit 1
fi
docker kill "$ek" >/dev/null
wait "$pid" || true
docker run --rm --entrypoint chown -v "$RUNS_DIR:/runs" "$ENGINE_IMAGE" -R "$UID_GID" /runs
state=$(docker inspect --format '{{.State.Status}} exit={{.State.ExitCode}}' "$ek")
printf 'killed: container_state=%s\n' "$state"
printf 'killed: strings_sent_before_kill=%s\n' "$(requests_of killed)"
killed_pdfs=("$RUNS_DIR"/killed/*.pdf)
printf 'killed: output_pdfs=%s\n' "${#killed_pdfs[@]}"
result_file=absent
if [[ -f "$RUNS_DIR/killed/result.txt" ]]; then result_file=present; fi
printf 'killed: result_file=%s\n' "$result_file"
killed_entries=("$RUNS_DIR"/killed/*)
names=()
for file in "${killed_entries[@]}"; do
  names+=("$(basename "$file")")
done
files_left=$(IFS=,; printf '%s' "${names[*]}")
printf 'killed: files_left=%s\n' "$files_left"
ec=$(start_engine "$net")
export USE_CACHE=1
for label in cache-1 cache-2; do
  wait_load
  engine_run "$ec" "$label" /fixtures/paper.pdf --pages "${ranges[1]}" --only-include-translated-page
done
unset USE_CACHE
wait_load
engine_run "$ec" cache-off /fixtures/paper.pdf --pages "${ranges[1]}" --only-include-translated-page
claim_runs "$ec"
ef=$(start_engine "$net")
export USE_CACHE=1
wait_load
engine_run "$ef" cache-fresh-container /fixtures/paper.pdf --pages "${ranges[1]}" --only-include-translated-page
unset USE_CACHE
claim_runs "$ef"
printf 'engine_cache: strings_sent first_run=%s second_run_same_container=%s ignore_cache_run=%s first_run_new_container=%s\n' "$(requests_of cache-1)" "$(requests_of cache-2)" "$(requests_of cache-off)" "$(requests_of cache-fresh-container)"
missing=0
require_row "$OUT_DIR/ranges.txt" "^whole: rc=0 pages=${N} " || missing=1
require_row "$OUT_DIR/ranges.txt" '^ranges: input_pages=[0-9]+ ranges=' || missing=1
require_row "$OUT_DIR/ranges.txt" '^merged ranges: pages=[0-9]+$' || missing=1
require_row "$OUT_DIR/ranges.txt" '^pages: whole=[0-9]+ merged=[0-9]+ match=' || missing=1
require_row "$OUT_DIR/ranges.txt" '^killed: container_state=' || missing=1
require_row "$OUT_DIR/ranges.txt" '^engine_cache: ' || missing=1
require_row "$OUT_DIR/ranges.txt" '^without_only_include_translated_page: ' || missing=1
ascii_only "$OUT_DIR/ranges.txt"
if ((compare_rc != 0 || missing != 0)); then
  log "ranges probe failed: compare_rc=$compare_rc missing_required_rows=$missing"
  exit 1
fi
log "ranges probe passed"
exit 0
