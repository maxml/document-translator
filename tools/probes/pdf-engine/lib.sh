# pdf-engine probe library: source it, never execute it.
# The sourcing script owns `set -euo pipefail`; this file works under it.
# The probes run pdf2zh-next in Docker with LibreTranslate as the translation
# engine and record what they observe. Every container, network and volume
# created here is recorded by id in $IDS_FILE when it is created and is
# removed by that recorded id only (see cleanup). Images are pinned by
# digest and are never removed.

readonly ENGINE_IMAGE='awwaawwa/pdfmathtranslate-next@sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453'
readonly TRANSLATOR_IMAGE='libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2'

_src="${BASH_SOURCE[0]}"
[[ "$_src" == */* ]] || _src="./$_src"
PROBE_DIR="$(cd "${_src%/*}" && pwd)"
unset _src
FIXTURES="${PROBE_FIXTURES:-$PROBE_DIR/fixtures}"
HELPERS="$PROBE_DIR/helpers"
OUT_DIR="${PROBE_OUT:-$PROBE_DIR/output}"
SAMPLES_DIR="${PROBE_SAMPLES:-$PROBE_DIR/samples}"
mkdir -p "${PROBE_WORK:-${TMPDIR:-/tmp}}" "$OUT_DIR" "$SAMPLES_DIR"
WORK_DIR="$(mktemp -d "${PROBE_WORK:-${TMPDIR:-/tmp}}/pdf-engine-probe.XXXXXX")"
RUNS_DIR="$WORK_DIR/runs"
IDS_FILE="$WORK_DIR/ids.txt"
mkdir -m 777 "$RUNS_DIR" # the engine runs as root inside the container
: > "$IDS_FILE"
LOAD_LIMIT="${LOAD_LIMIT:-20}"
ENGINE_TIMEOUT_S="${ENGINE_TIMEOUT_S:-1500}"
UID_GID="$(id -u):$(id -g)"

log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
record() { printf '%s %s %s\n' "$1" "$2" "$3" >> "$IDS_FILE"; }

# Removal is by recorded id only; "no such object" counts as already removed.
cleanup() {
  local rc=$? kind k id name out fail=0
  local -A n=([container]=0 [network]=0 [volume]=0)
  local -a rmcmd=()
  for kind in container network volume; do
    case "$kind" in container) rmcmd=(docker rm -f) ;; network) rmcmd=(docker network rm) ;; volume) rmcmd=(docker volume rm) ;; esac
    [[ -s "$IDS_FILE" ]] || continue
    while read -r k id name <&3; do
      [[ "$k" == "$kind" ]] || continue
      if out="$("${rmcmd[@]}" "$id" 2>&1)"; then
        log "cleanup: removed $kind $name ($id)"; n[$kind]=$((n[$kind] + 1))
      elif [[ "$out" == *[Nn]o\ such* || "$out" == *"not found"* ]]; then
        log "cleanup: $kind $name ($id) already gone"
      else
        log "cleanup: WARNING: cannot remove $kind $name ($id): $out"; fail=$((fail + 1))
      fi
    done 3< "$IDS_FILE"
  done
  [[ ! -e "$IDS_FILE" ]] || : > "$IDS_FILE" # a second run finds nothing to remove
  log "cleanup: containers=${n[container]} networks=${n[network]} volumes=${n[volume]}"
  if [[ "${PROBE_KEEP_WORK:-0}" == 1 ]]; then
    log "cleanup: keeping $WORK_DIR"
  elif [[ -d "$WORK_DIR" ]] && ! rm -rf -- "$WORK_DIR"; then
    log "cleanup: WARNING: cannot remove $WORK_DIR"
  fi
  if (( fail > 0 && rc == 0 )); then exit 1; fi
  return 0
}
trap cleanup EXIT INT TERM
# A signal must end the script; leaving through EXIT runs cleanup.
trap 'exit 130' INT; trap 'exit 143' TERM

wait_load() {
  [[ "${PROBE_SKIP_LOAD_WAIT:-0}" != 1 ]] || return 0
  local load
  while read -r load _ < /proc/loadavg && awk -v l="$load" -v m="$LOAD_LIMIT" 'BEGIN { exit !(l + 0 >= m + 0) }'; do
    log "load average $load >= $LOAD_LIMIT, waiting"; sleep 20
  done
  log "uptime: load average $(< /proc/loadavg)"
}
ensure_images() {
  local img pulled=""
  for img in "$ENGINE_IMAGE" "$TRANSLATOR_IMAGE"; do
    docker image inspect "$img" >/dev/null 2>&1 && continue
    log "pulling $img"; docker pull "$img" >&2 || return 1; pulled+=" $img"
  done
  log "images pulled:${pulled:- none}"
}
new_network() {
  local name="pdfprobe-$$-$1" want=false id flag
  local -a opt=()
  if [[ "${2:-}" == internal ]]; then want=true; opt=(--internal); fi
  id="$(docker network create ${opt[@]+"${opt[@]}"} "$name")" || return 1
  record network "$id" "$name"
  flag="$(docker network inspect --format '{{.Internal}}' "$id")" || return 1
  [[ "$flag" == "$want" ]] || { log "network $name: Internal=$flag, expected $want"; return 1; }
  printf '%s\n' "$id"
}
network_members() {
  docker network inspect --format '{{range .Containers}}{{.Name}}{{"\n"}}{{end}}' "$1" |
    awk 'NF { a[++n] = $1 } END { for (i = 2; i <= n; i++) { v = a[i]; for (j = i - 1; j > 0 && a[j] > v; j--) a[j + 1] = a[j]; a[j + 1] = v } for (i = 1; i <= n; i++) printf "%s%s", a[i], (i < n ? " " : ""); print "" }'
}
wait_translator() {
  local id="$1" i
  for ((i = 1; i <= 120; i++)); do
    if docker exec "$id" python -c "import urllib.request as u;u.urlopen('http://localhost:5000/languages',timeout=3)" >/dev/null 2>&1; then log "translator ready (poll $i)"; return 0; fi
    sleep 3
  done
  log "translator not ready; last 30 log lines:"; docker logs --tail 30 "$id" >&2 2>&1 || true
  return 1
}
# Create (not start) a container, record it at once, print its id.
_create() {
  local id name
  id="$(docker create "$@")" || return 1
  name="$(docker inspect --format '{{.Name}}' "$id" 2>/dev/null || true)"
  record container "$id" "${name#/}"
  printf '%s\n' "$id"
}
# Start a translator on network $1 with models volume $2; print its id.
_translator_on() {
  local id
  id="$(_create --network "$1" --network-alias lt -v "$2:/home/libretranslate/.local" "$TRANSLATOR_IMAGE" --load-only en,uk --disable-web-ui)" || return 1
  docker start "$id" >/dev/null && wait_translator "$id" || return 1
  printf '%s\n' "$id"
}
models_volume() {
  local vol="pdfprobe-$$-models" cache="$WORK_DIR/models-volume" net id
  [[ -z "${PROBE_MODELS_VOLUME:-}" ]] || { printf '%s\n' "$PROBE_MODELS_VOLUME"; return 0; }
  [[ ! -s "$cache" ]] || { printf '%s\n' "$(< "$cache")"; return 0; } # built once per run
  docker volume create "$vol" >/dev/null || return 1
  record volume "$vol" "$vol"
  id="$(_create --rm --user root --entrypoint chown -v "$vol:/data" "$TRANSLATOR_IMAGE" 1032:65534 /data)" || return 1
  docker start -a "$id" >&2 || return 1
  net="$(new_network models)" || return 1
  id="$(_translator_on "$net" "$vol")" || return 1
  docker rm -f "$id" >/dev/null && docker network rm "$net" >/dev/null || return 1
  printf '%s\n' "$vol" > "$cache"; printf '%s\n' "$vol"
}
start_translator() {
  local vol
  vol="$(models_volume)" || return 1
  _translator_on "$1" "$vol"
}
start_engine() {
  local net="$1" id; shift
  id="$(_create --network "$net" -v "$FIXTURES:/fixtures:ro" -v "$HELPERS:/helpers:ro" -v "$RUNS_DIR:/runs" -e LT_URL=http://lt:5000 "$@" --entrypoint sleep "$ENGINE_IMAGE" 7200)" || return 1
  docker start "$id" >/dev/null || return 1
  printf '%s\n' "$id"
}
_base_args() {
  _BASE=(--lang-in en --lang-out uk --no-auto-extract-glossary --qps 8)
  [[ "${USE_CACHE:-0}" == 1 ]] || _BASE+=(--ignore-cache)
  _BASE+=(--output "/runs/$1")
}
# Run pdf2zh_next in container $1 as run $2 under timeout $3 with the engine
# arguments that follow; the RESULT line is printed and stored. Always returns 0.
_exec_engine() {
  local cid="$1" label="$2" limit="$3" e; shift 3
  local -a envargs=(-e "PROBE_TRANSLATOR_LOG=/runs/$label/requests.jsonl")
  for e in ${ENGINE_ENV[@]+"${ENGINE_ENV[@]}"}; do envargs+=(-e "$e"); done
  docker exec "${envargs[@]}" "$cid" sh -c '
label="$1"; limit="$2"; shift 2; dir="/runs/$label"; mkdir -p "$dir"
t0=$(date +%s.%N)
timeout -k 20 "$limit" pdf2zh_next "$@" > "$dir/engine.log" 2>&1; rc=$?
t1=$(date +%s.%N)
secs=$(python -c "import sys; print(round(float(sys.argv[2]) - float(sys.argv[1]), 1))" "$t0" "$t1")
printf "RESULT label=%s rc=%s seconds=%s\n" "$label" "$rc" "$secs" > "$dir/result.txt"; cat "$dir/result.txt"
' sh "$label" "$limit" "$@" || log "warning: docker exec failed for $label (rc=$?)"
  return 0
}
engine_run() {
  local cid="$1" label="$2" input="$3"; shift 3
  _base_args "$label"
  _exec_engine "$cid" "$label" "$ENGINE_TIMEOUT_S" --clitranslator --clitranslator-command "python /helpers/translator.py" "${_BASE[@]}" "$@" "$input"
}
engine_run_default() {
  _base_args "$2"
  _exec_engine "$1" "$2" 120 "${_BASE[@]}" "$3"
}
claim_runs() { docker exec "$1" chown -R "$UID_GID" /runs; }
ascii_only() {
  local f s rc=0
  for f in "$@"; do
    s=0; LC_ALL=C grep -q -P '[^\x00-\x7F]' "$f" || s=$?
    if ((s == 0)); then log "non-ASCII byte in $f"; rc=1; elif ((s > 1)); then log "cannot read $f"; rc=1; fi
  done
  return "$rc"
}
require_row() { grep -q -E -e "$2" -- "$1" || { log "missing row: $2 in $1"; return 1; }; }
