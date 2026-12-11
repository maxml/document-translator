#!/usr/bin/env bash
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

IMAGE="libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2"
LANGS="en,uk,de"
OUT="${OUT:-$HERE/samples/run.json}"
LOAD_LIMIT="${LOAD_LIMIT:-20}"
READY_TIMEOUT_S="${READY_TIMEOUT_S:-900}"

log() {
  printf 'unit-size: %s\n' "$*" >&2
}

LOAD="$(awk '{print $1}' /proc/loadavg)"
if awk -v load="$LOAD" -v limit="$LOAD_LIMIT" 'BEGIN { exit !(load >= limit) }'; then log "1-minute load average $LOAD is at least $LOAD_LIMIT"; exit 3; fi

if ! docker image inspect "$IMAGE" >/dev/null 2>&1; then log "engine image is not present locally: $IMAGE"; exit 4; fi
IMAGE_ID="$(docker image inspect --format '{{.Id}}' "$IMAGE")"
log "using image $IMAGE ($IMAGE_ID)"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/unit-size.XXXXXX")"

cleanup() {
  local status=$?
  trap - EXIT
  if [[ -s "$WORK/container.id" ]]; then
    local cid
    cid="$(cat "$WORK/container.id")"
    if docker rm -f "$cid" >/dev/null; then log "removed container $cid"; else log "failed to remove container $cid"; fi
  fi
  if [[ -f "$WORK/volume.name" ]]; then
    local vol
    vol="$(cat "$WORK/volume.name")"
    if docker volume rm "$vol" >/dev/null; then :; else log "failed to remove volume $vol"; fi
  fi
  rm -rf "$WORK" || log "failed to remove work directory $WORK"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

if [[ "${MODELS_VOLUME+x}" == x ]]; then
  VOL="$MODELS_VOLUME"
  docker volume inspect "$VOL" >/dev/null 2>&1 || { log "models volume is not present: $VOL"; exit 6; }
else
  VOL="unit-size-models-$$-$(date +%s)"
  docker volume create "$VOL" >/dev/null
  printf '%s\n' "$VOL" > "$WORK/volume.name"
fi
docker run --rm --user root -v "$VOL:/m" --entrypoint chown "$IMAGE" -R 1032:65534 /m >/dev/null

CID="$(docker run -d --name "unit-size-probe-$$" -p 127.0.0.1::5000 -v "$VOL:/home/libretranslate/.local" "$IMAGE" --load-only "$LANGS" --disable-web-ui)"
printf '%s\n' "$CID" > "$WORK/container.id"
PORT="$(docker port "$CID" 5000/tcp | head -n1 | sed 's/.*://')"
URL="http://127.0.0.1:$PORT"
elapsed=0
show_logs() { docker logs "$CID" 2>&1 | tail -n 30 >&2 || log "could not read engine logs"; }
while true; do
  if curl -s -m 3 -o /dev/null -f "$URL/languages"; then
    log "engine ready after $elapsed s"
    break
  fi
  if [[ "$(docker inspect --format '{{.State.Running}}' "$CID" 2>/dev/null || true)" != true ]]; then
    show_logs
    exit 5
  fi
  if [[ "$elapsed" -ge "$READY_TIMEOUT_S" ]]; then
    show_logs
    exit 5
  fi
  sleep 5
  elapsed="$((elapsed + 5))"
done
rc=0; node "$HERE/probe.mjs" --url "$URL" --out "$OUT" "$@" || rc=$?
log "probe finished with exit code $rc"
if [[ "$rc" -eq 0 ]]; then node "$HERE/summarize.mjs" "$HERE/output" > "$HERE/output/ratio-summary.txt" || log "summary of the committed reports failed"; fi
exit "$rc"
