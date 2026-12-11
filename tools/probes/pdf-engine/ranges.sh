#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

mkdir -p "$OUT_DIR"
export LC_ALL=C
exec > >(tee "$OUT_DIR/ranges.txt") 2>&1
shopt -s nullglob dotglob

pages_of() {
  pdfinfo "$1" | awk '/^Pages:/ { print $2; exit }'
}

requests_of() {
  local file="$RUNS_DIR/$1/requests.jsonl"
  if [[ -f "$file" ]]; then
    grep -c '"event":"start"' "$file" || true
  else
    printf '0\n'
  fi
}

mono_of() {
  local files=( "$RUNS_DIR/$1/"*.mono.pdf )
  [[ -f "${files[0]:-}" ]] || return 1
  printf '%s\n' "${files[0]}"
}

result_value() {
  awk -v key="$2" '{
    for (i = 1; i <= NF; i++) {
      split($i, pair, "=")
      if (pair[1] == key) {
        print pair[2]
        exit
      }
    }
  }' "$RUNS_DIR/$1/result.txt"
}

net=$(new_network ranges internal)
start_translator "$net" >/dev/null
eng=$(start_engine "$net")

wait_load
engine_run "$eng" whole /fixtures/paper.pdf
claim_runs "$eng"
whole_pdf=$(mono_of whole)
whole_rc=$(result_value whole rc)
whole_seconds=$(result_value whole seconds)
printf 'whole: rc=%s pages=%s seconds=%s\n' "$whole_rc" "$(pages_of "$whole_pdf")" "$whole_seconds"

range_seconds=()
range_pdfs=()
for r in 1-3 4-6 7-9; do
  wait_load
  engine_run "$eng" "range-$r" /fixtures/paper.pdf --pages "$r" --only-include-translated-page
  range_seconds+=( "$(result_value "range-$r" seconds)" )
done
claim_runs "$eng"
for r in 1-3 4-6 7-9; do
  pdf=$(mono_of "range-$r")
  range_pdfs+=( "$pdf" )
  printf 'range %s: rc=%s pages=%s seconds=%s\n' "$r" \
    "$(result_value "range-$r" rc)" "$(pages_of "$pdf")" \
    "$(result_value "range-$r" seconds)"
done
docker exec "$eng" python /helpers/merge_pdfs.py /runs/merged.mono.pdf \
  "/runs/range-1-3/${range_pdfs[0]##*/}" \
  "/runs/range-4-6/${range_pdfs[1]##*/}" \
  "/runs/range-7-9/${range_pdfs[2]##*/}"
claim_runs "$eng"
merged_pdf="$RUNS_DIR/merged.mono.pdf"
printf 'merged ranges: pages=%s\n' "$(pages_of "$merged_pdf")"
sum_seconds=$(awk -v a="${range_seconds[0]}" -v b="${range_seconds[1]}" \
  -v c="${range_seconds[2]}" 'BEGIN { print a + b + c }')
printf 'whole seconds=%s sum of range seconds=%s\n' "$whole_seconds" "$sum_seconds"
set +e
node "$HELPERS/compare-pdfs.mjs" whole "$whole_pdf" merged "$merged_pdf"
compare_rc=$?
set -e

wait_load
engine_run "$eng" range-noflag /fixtures/paper.pdf --pages 4-6
claim_runs "$eng"
noflag_pdf=$(mono_of range-noflag)
noflag_pages=$(pages_of "$noflag_pdf")
translated_pages=0
for ((n = 1; n <= noflag_pages; n++)); do
  if LC_ALL=C.UTF-8 pdftotext -f "$n" -l "$n" "$noflag_pdf" - |
    LC_ALL=C.UTF-8 grep -q -P '[\x{0400}-\x{04FF}]'; then
    translated_pages=$((translated_pages + 1))
  fi
done
printf 'without_only_include_translated_page: pages=%s translated_pages=%s\n' \
  "$noflag_pages" "$translated_pages"
printf 'untranslated_pages_in_output=%s\n' "$((noflag_pages - translated_pages))"

ek=$(start_engine "$net")
wait_load
engine_run "$ek" killed /fixtures/paper.pdf --pages 4-6 --only-include-translated-page &
kill_job=$!
killed_requests=0
for ((i = 0; i < 300; i++)); do
  killed_requests=$(requests_of killed)
  if (( killed_requests >= 10 )); then
    break
  fi
  sleep 1
done
docker kill "$ek" >/dev/null 2>&1 || true
wait "$kill_job" || true
docker run --rm --entrypoint chown -v "$RUNS_DIR:/runs" "$ENGINE_IMAGE" \
  -R "$UID_GID" /runs
killed_state=$(docker inspect --format '{{.State.Status}} exit={{.State.ExitCode}}' "$ek")
printf 'killed: container_state=%s\n' "$killed_state"
printf 'killed: strings_sent_before_kill=%s\n' "$(requests_of killed)"
killed_pdfs=( "$RUNS_DIR/killed/"*.pdf )
printf 'killed: output_pdfs=%s\n' "${#killed_pdfs[@]}"
if [[ -f "$RUNS_DIR/killed/result.txt" ]]; then
  printf 'killed: result_file=present\n'
else
  printf 'killed: result_file=absent\n'
fi
killed_files=''
for file in "$RUNS_DIR/killed/"*; do
  [[ -e "$file" ]] || continue
  name=${file##*/}
  if [[ -n "$killed_files" ]]; then
    killed_files+=,
  fi
  killed_files+="$name"
done
printf 'killed: files_left=%s\n' "$killed_files"

ec=$(start_engine "$net")
export USE_CACHE=1
wait_load
engine_run "$ec" cache-1 /fixtures/paper.pdf --pages 4-6 --only-include-translated-page
claim_runs "$ec"
wait_load
engine_run "$ec" cache-2 /fixtures/paper.pdf --pages 4-6 --only-include-translated-page
claim_runs "$ec"
unset USE_CACHE
wait_load
engine_run "$ec" cache-off /fixtures/paper.pdf --pages 4-6 --only-include-translated-page
claim_runs "$ec"
ef=$(start_engine "$net")
export USE_CACHE=1
wait_load
engine_run "$ef" cache-fresh-container /fixtures/paper.pdf --pages 4-6 --only-include-translated-page
claim_runs "$ef"
unset USE_CACHE
printf 'engine_cache: strings_sent first_run=%s second_run_same_container=%s ignore_cache_run=%s first_run_new_container=%s\n' \
  "$(requests_of cache-1)" "$(requests_of cache-2)" \
  "$(requests_of cache-off)" "$(requests_of cache-fresh-container)"

required_ok=1
for row in '^whole: rc=0 pages=9 ' '^merged ranges: pages=[0-9]+$' \
  '^pages: whole=[0-9]+ merged=[0-9]+ match=' '^killed: container_state=' \
  '^engine_cache: ' '^without_only_include_translated_page: '; do
  if ! require_row "$OUT_DIR/ranges.txt" "$row"; then
    required_ok=0
  fi
done
if ! ascii_only "$OUT_DIR/ranges.txt"; then
  required_ok=0
fi
if (( compare_rc != 0 || required_ok == 0 )); then
  log "ERROR: range or recovery probe failed"
  exit 1
fi
log "Range and recovery probe passed"
