# lib.sh - shared functions for the pdf-engine probes (sourced, never executed).
#
# The probes run pdf2zh-next in Docker with LibreTranslate as the translation
# engine and record what they observe. The sourcing script enables
# "set -euo pipefail"; this file does not, but it works under it.
# Every container, network and volume created here is recorded by id in
# $IDS_FILE at creation time and removed by that id only. Functions called
# inside $(...) answer on stdout, log on stderr and check their own failures
# (errexit is not inherited there). Images are never removed.

readonly ENGINE_IMAGE='awwaawwa/pdfmathtranslate-next@sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453'
readonly TRANSLATOR_IMAGE='libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2'

_lib_src="${BASH_SOURCE[0]}"; [[ "$_lib_src" == */* ]] || _lib_src="./$_lib_src"
PROBE_DIR="$(cd -- "${_lib_src%/*}/" && pwd)"
FIXTURES="${PROBE_FIXTURES:-$PROBE_DIR/fixtures}"
HELPERS="$PROBE_DIR/helpers"
OUT_DIR="${PROBE_OUT:-$PROBE_DIR/output}"
SAMPLES_DIR="${PROBE_SAMPLES:-$PROBE_DIR/samples}"
LOAD_LIMIT="${LOAD_LIMIT:-20}"
ENGINE_TIMEOUT_S="${ENGINE_TIMEOUT_S:-1500}"
UID_GID="$(id -u):$(id -g)"
mkdir -p -- "$OUT_DIR" "$SAMPLES_DIR" "${PROBE_WORK:-${TMPDIR:-/tmp}}"
WORK_DIR="$(mktemp -d "${PROBE_WORK:-${TMPDIR:-/tmp}}/pdf-engine-probe.XXXXXX")"
RUNS_DIR="$WORK_DIR/runs"
IDS_FILE="$WORK_DIR/ids.txt"
mkdir -p -- "$RUNS_DIR"
chmod 777 "$RUNS_DIR"  # the engine runs as root inside the container
: > "$IDS_FILE"
: > "$WORK_DIR/loads"

# Script run inside the engine container: $1=label, $2=time limit, rest=command.
read -r -d '' _ENGINE_SH <<'EOS' || true
l=$1; t=$2; shift 2; mkdir -p "/runs/$l"
s=$(date +%s.%N)
timeout "$t" "$@" >"/runs/$l/engine.log" 2>&1
rc=$?; e=$(date +%s.%N)
python -c 'import sys;a=sys.argv;print("RESULT label=%s rc=%s seconds=%.1f"%(a[1],a[2],float(a[4])-float(a[3])))' "$l" "$rc" "$s" "$e" | tee "/runs/$l/result.txt"
EOS

log() { printf '[%s] %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
record() { printf '%s %s %s\n' "$1" "$2" "$3" >> "$IDS_FILE"; }
mark_removed() { printf '%s\n' "$1" >> "$WORK_DIR/removed.txt"; }
is_removed() { [[ -f "$WORK_DIR/removed.txt" ]] && grep -qxF -- "$1" "$WORK_DIR/removed.txt"; }
next_n() {  # the counter lives in a file because callers run in $(...) subshells
  local n=0 f="$WORK_DIR/counter"
  if [[ -f "$f" ]]; then read -r n < "$f"; fi
  printf '%s\n' "$((n + 1))" | tee "$f"
}

cleanup() {
  local rc=$? kind k id name failed=0
  local -a cmd
  local -A removed=([container]=0 [network]=0 [volume]=0)
  for kind in container network volume; do
    [[ -f "$IDS_FILE" ]] || break
    while read -r k id name; do
      if [[ "$k" != "$kind" ]] || is_removed "$id"; then continue; fi
      case "$kind" in container) cmd=(docker rm -f) ;; network) cmd=(docker network rm) ;; *) cmd=(docker volume rm) ;; esac
      if "${cmd[@]}" "$id" </dev/null >/dev/null 2>&1; then
        mark_removed "$id"; removed[$kind]=$((removed[$kind] + 1)); log "removed $kind $name ($id)"
      else
        failed=$((failed + 1)); log "WARNING: could not remove $kind $name ($id)"
      fi
    done < "$IDS_FILE"
  done
  log "cleanup: containers=${removed[container]} networks=${removed[network]} volumes=${removed[volume]}"
  if [[ "${PROBE_KEEP_WORK:-0}" != 1 && -d "${WORK_DIR:-}" ]]; then rm -rf -- "$WORK_DIR" || log "WARNING: could not remove $WORK_DIR"; fi
  if ((failed > 0 && rc == 0)); then exit 1; fi
}
trap cleanup EXIT INT TERM

wait_load() {
  local load
  if [[ "${PROBE_SKIP_LOAD_WAIT:-0}" == 1 ]]; then read -r load _ < /proc/loadavg; printf '%s\n' "$load" >> "$WORK_DIR/loads"; return 0; fi
  while read -r load _ < /proc/loadavg && awk -v l="$load" -v m="$LOAD_LIMIT" 'BEGIN { exit !(l + 0 >= m + 0) }'; do
    log "load average $load is not below $LOAD_LIMIT, waiting"; sleep 20
  done
  log "load average $load"
  printf '%s\n' "$load" >> "$WORK_DIR/loads"
}

ensure_images() {
  local img pulled=""
  for img in "$ENGINE_IMAGE" "$TRANSLATOR_IMAGE"; do
    docker image inspect "$img" >/dev/null 2>&1 && continue
    log "pulling $img"; docker pull "$img" >&2 || return 1; pulled="$pulled $img"
  done
  log "pulled:${pulled:- none}"
}

new_network() {
  local name="pdfprobe-$$-$1" id got want=false
  local -a flag=()
  if [[ "${2:-}" == internal ]]; then flag=(--internal); want=true; fi
  id="$(docker network create ${flag[@]+"${flag[@]}"} "$name")" || return 1
  record network "$id" "$name"
  got="$(docker network inspect --format '{{.Internal}}' "$id")" || return 1
  [[ "$got" == "$want" ]] || { log "network $name: Internal=$got but $want was requested"; return 1; }
  printf '%s\n' "$id"
}

network_members() {
  docker network inspect --format '{{range .Containers}}{{println .Name}}{{end}}' "$1" |
    sort | awk 'NF { printf "%s%s", (n++ ? " " : ""), $0 } END { print "" }'
}

create_container() {  # ROLE DOCKER_CREATE_ARGS... ; prints the container id
  local role="$1" name id; shift
  name="pdfprobe-$$-$role-$(next_n)"
  id="$(docker create --name "$name" "$@")" || return 1
  record container "$id" "$name"
  printf '%s\n' "$id"
}

wait_translator() {
  local id="$1" i
  for ((i = 0; i < 120; i++)); do
    docker exec "$id" python -c "import urllib.request as u;u.urlopen('http://localhost:5000/languages',timeout=3)" >/dev/null 2>&1 && return 0
    sleep 3
  done
  log "translator $id did not answer after 120 polls; last log lines:"
  docker logs --tail 30 "$id" >&2 2>&1
  return 1
}

models_volume() {
  local vol net hid cid cache="$WORK_DIR/models-volume"
  if [[ -n "${PROBE_MODELS_VOLUME:-}" ]]; then printf '%s\n' "$PROBE_MODELS_VOLUME"; return 0; fi
  if [[ -s "$cache" ]]; then cat -- "$cache"; return 0; fi
  log "creating the models volume (the en and uk models are downloaded now)"
  vol="$(docker volume create "pdfprobe-$$-models")" || return 1
  record volume "$vol" "$vol"
  hid="$(create_container helper --rm --user root --entrypoint chown -v "$vol:/m" "$TRANSLATOR_IMAGE" 1032:65534 /m)" || return 1
  docker start -a "$hid" >&2 || return 1
  net="$(new_network models)" || return 1
  cid="$(create_container translator --network "$net" -v "$vol:/home/libretranslate/.local" "$TRANSLATOR_IMAGE" --load-only en,uk --disable-web-ui)" || return 1
  docker start "$cid" >/dev/null && wait_translator "$cid" || return 1
  docker rm -f "$cid" >/dev/null && docker network rm "$net" >/dev/null || return 1
  mark_removed "$hid"; mark_removed "$cid"; mark_removed "$net"
  printf '%s\n' "$vol" | tee "$cache"
}

start_translator() {
  local net="$1" vol id
  vol="$(models_volume)" || return 1
  id="$(create_container translator --network "$net" --network-alias lt -v "$vol:/home/libretranslate/.local" "$TRANSLATOR_IMAGE" --load-only en,uk --disable-web-ui)" || return 1
  docker start "$id" >/dev/null && wait_translator "$id" || return 1
  printf '%s\n' "$id"
}

start_engine() {
  local net="$1"; shift
  local id
  id="$(create_container engine --network "$net" --entrypoint sleep -v "$FIXTURES:/fixtures:ro" -v "$HELPERS:/helpers:ro" -v "$RUNS_DIR:/runs" -e LT_URL=http://lt:5000 "$@" "$ENGINE_IMAGE" 7200)" || return 1
  docker start "$id" >/dev/null || return 1
  printf '%s\n' "$id"
}

_engine_go() {  # CID LABEL LIMIT SELECT(1|0) INPUT [ENGINE_ARGS...]
  local cid="$1" label="$2" limit="$3" select="$4" input="$5" kv
  shift 5
  local -a cmd=(pdf2zh_next) envs=(-e COLUMNS=300 -e "PROBE_TRANSLATOR_LOG=/runs/$label/requests.jsonl")
  if [[ "$select" == 1 ]]; then cmd+=(--clitranslator --clitranslator-command "python /helpers/translator.py"); fi
  cmd+=(--lang-in en --lang-out uk --no-auto-extract-glossary --qps 8)
  [[ "${USE_CACHE:-0}" == 1 ]] || cmd+=(--ignore-cache)
  cmd+=(--output "/runs/$label" "$@" "$input")
  for kv in ${ENGINE_ENV[@]+"${ENGINE_ENV[@]}"}; do envs+=(-e "$kv"); done
  docker exec "${envs[@]}" "$cid" sh -c "$_ENGINE_SH" sh "$label" "$limit" "${cmd[@]}" || log "WARNING: docker exec failed for $label"
}
engine_run() { local cid="$1" label="$2"; shift 2; _engine_go "$cid" "$label" "$ENGINE_TIMEOUT_S" 1 "$@"; }
engine_run_default() { _engine_go "$1" "$2" 120 0 "$3"; }
claim_runs() { docker exec "$1" chown -R "$UID_GID" /runs; }

# translated_pages PDF: prints how many pages of the PDF contain Cyrillic letters (the target language is Ukrainian).
translated_pages() {
  local pdf="$1" pages p hits n=0
  pages=$(pdfinfo "$pdf" | awk '/^Pages:/ {print $2}')
  for ((p = 1; p <= pages; p++)); do
    hits=$(pdftotext -f "$p" -l "$p" "$pdf" - | LC_ALL=C.UTF-8 grep -c -P '[\x{0400}-\x{04FF}]' || true)
    if ((hits > 0)); then n=$((n + 1)); fi
  done
  printf '%s\n' "$n"
}

ascii_only() {
  local f bad=0
  for f in "$@"; do
    if LC_ALL=C grep -q -P '[^\x00-\x7F]' "$f"; then log "non-ASCII byte in $f"; bad=1; fi
  done
  return "$bad"
}
require_row() {
  grep -E -q -e "$2" "$1" && return 0
  log "missing row: $2 in $1"; return 1
}
