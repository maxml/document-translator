#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

wait_load
ensure_images

int_net=$(new_network egress-internal internal)
open_net=$(new_network egress-open)
flag=$(docker network inspect --format '{{.Internal}}' "$int_net")
echo "internal_network_flag=$flag"

observe() {
  local label="$1" net="$2" eng sn i ready=0 logs rc dir
  dir="$RUNS_DIR/egress-$label"
  start_translator "$net" >/dev/null
  eng=$(start_engine "$net")
  echo "$label network_members=$(network_members "$net")"
  docker exec "$eng" python /helpers/net_check.py > "$OUT_DIR/egress-netcheck-$label.txt"
  sn=$(docker run -d --network "container:$eng" -v "$HELPERS:/helpers:ro" \
    --entrypoint python "$ENGINE_IMAGE" /helpers/sniff.py)
  record container "$sn" "egress-sniffer-$label"
  for i in $(seq 1 30); do
    logs=$(docker logs "$sn" 2>&1 || true)
    if grep -q '^sniffer ready' <<<"$logs"; then ready=1; break; fi
    sleep 1
  done
  if [ "$ready" != 1 ]; then log "sniffer not ready on $label"; return 1; fi
  wait_load
  engine_run "$eng" "egress-$label" /fixtures/short.pdf
  docker stop -t 20 "$sn" >/dev/null
  docker logs "$sn" 2>&1 | sed -n 's/^CAPTURE //p' > "$OUT_DIR/egress-capture-$label.jsonl"
  claim_runs "$eng"
  rc=$(sed -n 's/.* rc=\([0-9]*\).*/\1/p' "$dir/result.txt")
  if [ "$rc" != 0 ]; then log "engine run failed on $label (rc=$rc)"; return 1; fi
  if ! compgen -G "$dir/*.mono.pdf" >/dev/null; then log "no mono pdf on $label"; return 1; fi
}

observe internal "$int_net"
observe open "$open_net"

int_log="$RUNS_DIR/egress-internal/requests.jsonl"
open_log="$RUNS_DIR/egress-open/requests.jsonl"
pairs() {
  node "$HELPERS/events-to-records.mjs" "$1" |
    node -e 'for (const x of require("fs").readFileSync(0, "utf8").split("\n")) { if (!x.trim()) continue; const r = JSON.parse(x); console.log(JSON.stringify(r.src) + "\t" + JSON.stringify(r.out)); }' |
    sort | md5sum
}
mono() { local f; f=$(compgen -G "$RUNS_DIR/egress-$1/*.mono.pdf" | sort | sed -n 1p); pdftotext "$f" -; }
state=different
if [ "$(mono internal)" = "$(mono open)" ] && [ "$(pairs "$int_log")" = "$(pairs "$open_log")" ]; then
  state=identical
fi
mkdir -p "$SAMPLES_DIR/egress"
cp "$int_log" "$SAMPLES_DIR/egress/internal-requests.jsonl"
cp "$open_log" "$SAMPLES_DIR/egress/open-requests.jsonl"

{
  for l in internal open; do sed "s/^/$l net_check: /" "$OUT_DIR/egress-netcheck-$l.txt"; done
  for l in internal open; do node "$HELPERS/summarize-capture.mjs" "$l" "$state" "$OUT_DIR/egress-capture-$l.jsonl"; done
} | tee "$OUT_DIR/egress.txt"

fail=0
ext=$(sed -n 's/^internal: external_hosts=\([0-9]*\) .*/\1/p' "$OUT_DIR/egress.txt")
if [ "${ext:-x}" != 0 ]; then log "internal run shows external_hosts=${ext:-unknown}"; fail=1; fi
if [ "$flag" != true ]; then log "internal_network_flag is not true: $flag"; fail=1; fi
if [ "$state" != identical ]; then log "outputs of internal and open runs are different"; fail=1; fi
require_row "$OUT_DIR/egress.txt" '^internal: external_hosts=[0-9]+ output=(identical|different)$' || { log "missing internal row"; fail=1; }
require_row "$OUT_DIR/egress.txt" '^open: external_hosts=[0-9]+ output=(identical|different)$' || { log "missing open row"; fail=1; }
ascii_only "$OUT_DIR"/egress*.txt "$OUT_DIR"/egress-capture-*.jsonl || { log "non-ascii content in output"; fail=1; }
exit "$fail"
