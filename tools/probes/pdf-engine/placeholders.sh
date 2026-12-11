#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
# Probe: do the {vN} placeholders and the numbers survive the translator, and
# does the translator ever answer with something that is no translation?

wait_load
ensure_images
net="$(new_network placeholders internal)"
start_translator "$net" > /dev/null
eng="$(start_engine "$net")"

engine_run "$eng" placeholders /fixtures/paper.pdf
claim_runs "$eng"

run="$RUNS_DIR/placeholders"
rc="$(grep -o -E 'rc=[0-9]+' "$run/result.txt" 2> /dev/null | awk '!seen {print; seen=1}' | cut -d= -f2 || true)"
if [ "$rc" != "0" ]; then
  log "engine run failed or rc unknown (rc=${rc:-none})"
  exit 1
fi
pdfs=("$run"/*.pdf)
if [ ! -e "${pdfs[0]}" ]; then
  log "no output PDF in run directory"
  exit 1
fi
monos=("$run"/*.mono.pdf)
if [ ! -e "${monos[0]}" ]; then
  log "no mono output PDF in run directory"
  exit 1
fi
mono="${monos[0]}"
if [ ! -f "$run/requests.jsonl" ]; then
  log "translator event log requests.jsonl is missing"
  exit 1
fi

node "$HELPERS/events-to-records.mjs" "$run/requests.jsonl" > "$WORK_DIR/records.jsonl"

versions="$(docker exec "$eng" python -c "import importlib.metadata as m; print(m.version('pdf2zh-next'), m.version('BabelDOC'))")"
read -r v_engine v_babeldoc <<< "$versions"
pages_of() { pdfinfo "$1" | awk '/^Pages:/ {print $2}'; }
leftover="$(pdftotext "$mono" - | grep -c -E '\{v[0-9]+\}' || true)"

mkdir -p "$OUT_DIR" "$SAMPLES_DIR/placeholders"
cp "$run/requests.jsonl" "$SAMPLES_DIR/placeholders/requests.jsonl"

{
  echo "engine=pdf2zh-next $v_engine babeldoc $v_babeldoc"
  echo "engine_image=$ENGINE_IMAGE"
  echo "translator_image=$TRANSLATOR_IMAGE"
  echo "input=paper.pdf pages=$(pages_of "$FIXTURES/paper.pdf")"
  echo "output_pages=$(pages_of "$mono")"
  echo "leftover_placeholders_in_output=$leftover"
  node "$HELPERS/report-placeholders.mjs" --rows "$OUT_DIR/placeholders-rows.txt" "$WORK_DIR/records.jsonl"
  echo "answers_with_translated_text=samples/placeholders/requests.jsonl"
} | tee "$OUT_DIR/placeholders.txt"

for re in \
  '^\[placeholder-result\]$' \
  '^\[garbage-answer\]$' \
  '^\[number-mismatches\]$' \
  '^requests_with_placeholders=[0-9]+$' \
  '^leftover_placeholders_in_output=[0-9]+$'; do
  require_row "$OUT_DIR/placeholders.txt" "$re" || { log "missing row matching: $re"; exit 1; }
done
ascii_only "$OUT_DIR/placeholders.txt" "$OUT_DIR/placeholders-rows.txt"
log "placeholders probe done"
