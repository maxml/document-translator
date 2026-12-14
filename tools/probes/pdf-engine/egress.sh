#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# Egress probe: what does the engine contact outside while it translates?
# Once on an internal network (production setting), once on an open one (control).
EGRESS_TXT="$OUT_DIR/egress.txt"
: > "$EGRESS_TXT"
row() { printf '%s\n' "$*" | tee -a "$EGRESS_TXT"; }
mono() { local f=("$RUNS_DIR/egress-$1"/*.mono.pdf); printf '%s' "${f[0]}"; }
text_sum() { pdftotext "$(mono "$1")" - | md5sum; }
pairs_sum() {
  node "$HELPERS/events-to-records.mjs" "$RUNS_DIR/egress-$1/requests.jsonl" |
    node -e 'for (const l of require("fs").readFileSync(0, "utf8").split("\n")) { if (l) { const r = JSON.parse(l); console.log(r.src + "\t" + r.out); } }' |
    LC_ALL=C sort | md5sum
}

observe() {
  local label=$1 net=$2 eng sniff logs rc i ready=0 run="$RUNS_DIR/egress-$1"
  start_translator "$net" > /dev/null
  eng=$(start_engine "$net")
  row "$label network_members=$(network_members "$net" | sed -E 's/pdfprobe-[0-9]+-([a-z]+)-[0-9]+/\1/g')"
  docker exec "$eng" python /helpers/net_check.py > "$OUT_DIR/egress-netcheck-$label.txt"
  sed "s/^/$label net_check: /" "$OUT_DIR/egress-netcheck-$label.txt" | tee -a "$EGRESS_TXT"
  sniff=$(docker run -d --network "container:$eng" -v "$HELPERS:/helpers:ro" --entrypoint python "$ENGINE_IMAGE" /helpers/sniff.py)
  record container "$sniff" "sniffer-$label"
  for i in $(seq 1 30); do
    logs=$(docker logs "$sniff" 2>&1 || true)
    if grep -q '^sniffer ready' <<<"$logs"; then ready=1; break; fi
    sleep 1
  done
  if [ "$ready" != 1 ]; then log "sniffer not ready ($label)"; exit 1; fi
  wait_load
  engine_run "$eng" "egress-$label" /fixtures/short.pdf >&2
  docker stop -t 20 "$sniff" > /dev/null
  docker logs "$sniff" 2>&1 | sed -n 's/^CAPTURE //p' > "$OUT_DIR/egress-capture-$label.jsonl"
  claim_runs "$eng"
  rc=$(sed -n '/rc=/{s/.*rc=\([0-9]*\).*/\1/p;q}' "$run/result.txt" || true)
  if [ "${rc:-}" != 0 ]; then log "engine run failed ($label): rc=${rc:-unknown}"; exit 1; fi
  compgen -G "$run/*.mono.pdf" > /dev/null || { log "no mono pdf ($label)"; exit 1; }
}

wait_load
ensure_images
net_int=$(new_network egress-internal internal)
net_open=$(new_network egress-open)
flag=$(docker network inspect --format '{{.Internal}}' "$net_int")
row "internal_network_flag=$flag"
observe internal "$net_int"
observe open "$net_open"

state=different
if [ "$(text_sum internal)" = "$(text_sum open)" ] && [ "$(pairs_sum internal)" = "$(pairs_sum open)" ]; then state=identical; fi
n_int=$(translated_pages "$(mono internal)"); n_open=$(translated_pages "$(mono open)"); row "internal output_translated_pages=$n_int"; row "open output_translated_pages=$n_open"
mkdir -p "$SAMPLES_DIR/egress"
cp "$RUNS_DIR/egress-internal/requests.jsonl" "$SAMPLES_DIR/egress/internal-requests.jsonl"
cp "$RUNS_DIR/egress-open/requests.jsonl" "$SAMPLES_DIR/egress/open-requests.jsonl"

sum_int=$(node "$HELPERS/summarize-capture.mjs" internal "$state" "$OUT_DIR/egress-capture-internal.jsonl")
sum_open=$(node "$HELPERS/summarize-capture.mjs" open "$state" "$OUT_DIR/egress-capture-open.jsonl")
row "$sum_int"
row "$sum_open"
ext_int=$(sed -n 's/^internal: external_hosts=\([0-9]*\) .*/\1/p' <<<"$sum_int")

fail=0
if [ "$flag" != true ]; then log "internal network flag is not true: $flag"; fail=1; fi
if [ "${ext_int:-}" != 0 ]; then log "internal run reached external hosts: ${ext_int:-unknown}"; fail=1; fi
if [ "$state" != identical ]; then log "outputs differ between internal and open runs"; fail=1; fi
if ((n_int == 0 || n_open == 0)); then log "output was not translated (internal=$n_int open=$n_open)"; fail=1; fi
require_row "$EGRESS_TXT" '^internal: external_hosts=[0-9]+ output=(identical|different)$' || fail=1
require_row "$EGRESS_TXT" '^open: external_hosts=[0-9]+ output=(identical|different)$' || fail=1
require_row "$EGRESS_TXT" '^internal output_translated_pages=[0-9]+$' || fail=1; require_row "$EGRESS_TXT" '^open output_translated_pages=[0-9]+$' || fail=1
ascii_only "$OUT_DIR"/egress*.txt "$OUT_DIR"/egress-capture-*.jsonl || fail=1
exit "$fail"
