# Shared helpers for the Docker-based pdf2zh-next probes.
# The sourcing script owns shell options.
# Images are pinned by digest and are never removed.
readonly ENGINE_IMAGE='awwaawwa/pdfmathtranslate-next@sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453'
readonly TRANSLATOR_IMAGE='libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2'
_probe_source="${BASH_SOURCE[0]}"
[[ "$_probe_source" == */* ]] || _probe_source="./$_probe_source"
PROBE_DIR="$(cd -- "${_probe_source%/*}" && pwd)"
unset _probe_source
FIXTURES="${PROBE_FIXTURES:-$PROBE_DIR/fixtures}"
HELPERS="$PROBE_DIR/helpers"
OUT_DIR="${PROBE_OUT:-$PROBE_DIR/output}"
SAMPLES_DIR="${PROBE_SAMPLES:-$PROBE_DIR/samples}"
WORK_DIR="$(mktemp -d "${PROBE_WORK:-${TMPDIR:-/tmp}}/pdf-engine-probe.XXXXXX")"
RUNS_DIR="$WORK_DIR/runs"
IDS_FILE="$WORK_DIR/ids.txt"
LOAD_LIMIT="${LOAD_LIMIT:-20}"
ENGINE_TIMEOUT_S="${ENGINE_TIMEOUT_S:-1500}"
UID_GID="$(id -u):$(id -g)"
mkdir -p "$OUT_DIR" "$SAMPLES_DIR" "$RUNS_DIR"
chmod 777 "$RUNS_DIR"; printf '0\n' > "$WORK_DIR/counter"; : > "$IDS_FILE"
PROBE_CLEANUP_DONE=0
log() { local stamp; stamp="$(date +%H:%M:%S)"; printf '[%s] %s\n' "$stamp" "$*" >&2; }
record() { local kind="$1" id="$2" name="$3"; printf '%s %s %s\n' "$kind" "$id" "$name" >> "$IDS_FILE"; }
_next_name() {
  local role="$1" n=0
  IFS= read -r n < "$WORK_DIR/counter" || n=0
  n=$((n + 1))
  printf '%s\n' "$n" > "$WORK_DIR/counter"
  printf 'pdfprobe-%s-%s-%s\n' "$$" "$role" "$n"
}
_unrecord() { local prefix="$1 $2 " line rows=""; while IFS= read -r line || [[ -n "$line" ]]; do [[ "$line" == "$prefix"* ]] || rows+="$line"$'\n'; done < "$IDS_FILE"; printf '%s' "$rows" > "$IDS_FILE"; }
wait_load() {
  local load rest
  if [[ "${PROBE_SKIP_LOAD_WAIT:-0}" == 1 ]]; then return 0; fi
  while read -r load rest < /proc/loadavg && awk -v n="$load" -v limit="$LOAD_LIMIT" 'BEGIN { exit !(n >= limit) }'; do
    log "load average $load >= $LOAD_LIMIT; sleeping 20s"
    sleep 20
  done
  log "uptime: $(</proc/uptime)"
}
ensure_images() {
  local image
  for image in "$ENGINE_IMAGE" "$TRANSLATOR_IMAGE"; do
    if ! docker image inspect "$image" >/dev/null 2>&1; then
      log "pulling image: $image"
      docker pull "$image" >&2 || return 1
      log "pulled image: $image"
    fi
  done
}
new_network() {
  local name="pdfprobe-$$-$1" id actual expected="false"
  local -a args=(network create)
  if [[ "${2:-}" == internal ]]; then args+=(--internal); expected="true"; fi
  if ! id="$(docker "${args[@]}" "$name")"; then log "network creation failed: $name"; return 1; fi
  record network "$id" "$name"
  actual="$(docker network inspect --format '{{.Internal}}' "$id")" || actual="unknown"
  if [[ "$actual" != "$expected" ]]; then log "network $id internal=$actual, expected $expected"; return 1; fi
  printf '%s\n' "$id"
}
network_members() {
  docker network inspect --format '{{range .Containers}}{{.Name}} {{end}}' "$1" |
    LC_ALL=C awk '{ for (i=1; i<=NF; i++) for (j=i+1; j<=NF; j++) if ($j < $i) { t=$i; $i=$j; $j=t } for (i=1; i<=NF; i++) printf "%s%s", $i, (i<NF ? OFS : ORS) } END { if (NR == 0) print "" }'
}
models_volume() {
  local volume net tid tname hid hname cache="$WORK_DIR/models-volume"
  if [[ -n "${PROBE_MODELS_VOLUME:-}" ]]; then printf '%s\n' "$PROBE_MODELS_VOLUME"; return 0; fi
  if [[ -r "$cache" ]]; then IFS= read -r volume < "$cache"; printf '%s\n' "$volume"; return 0; fi
  volume="pdfprobe-$$-models"
  docker volume create "$volume" >/dev/null || return 1
  record volume "$volume" "$volume"
  hname="$(_next_name helper)"
  hid="$(docker create --rm --name "$hname" --user root --entrypoint chown --volume "$volume:/home/libretranslate/.local" "$TRANSLATOR_IMAGE" 1032:65534 /home/libretranslate/.local)" || return 1
  record container "$hid" "$hname"
  if ! docker start -a "$hid" >/dev/null 2>&1; then log "could not prepare models volume $volume"; return 1; fi
  _unrecord container "$hid"
  net="$(new_network models)" || return 1
  tname="$(_next_name translator)"
  tid="$(docker create --name "$tname" --network "$net" --volume "$volume:/home/libretranslate/.local" "$TRANSLATOR_IMAGE" --load-only en,uk --disable-web-ui)" || return 1
  record container "$tid" "$tname"
  docker start "$tid" >/dev/null || return 1
  wait_translator "$tid" || return 1
  if ! docker rm -f "$tid" >/dev/null 2>&1; then log "warning: could not remove model loader $tid"; return 1; fi
  _unrecord container "$tid"; log "models_volume: removed container $tid"
  if ! docker network rm "$net" >/dev/null 2>&1; then log "warning: could not remove model network $net"; return 1; fi
  _unrecord network "$net"; log "models_volume: removed network $net"
  printf '%s\n' "$volume" > "$cache"
  printf '%s\n' "$volume"
}
start_translator() {
  local volume name id
  volume="$(models_volume)" || return 1
  name="$(_next_name translator)"
  id="$(docker create --name "$name" --network "$1" --network-alias lt --volume "$volume:/home/libretranslate/.local" "$TRANSLATOR_IMAGE" --load-only en,uk --disable-web-ui)" || return 1
  record container "$id" "$name"
  docker start "$id" >/dev/null || return 1
  wait_translator "$id" || return 1
  printf '%s\n' "$id"
}
wait_translator() {
  local id="$1" attempt
  for ((attempt=1; attempt<=120; attempt++)); do
    if docker exec "$id" python -c "import urllib.request as u;u.urlopen('http://localhost:5000/languages',timeout=3)" >/dev/null 2>&1; then return 0; fi
    if ((attempt < 120)); then sleep 3; fi
  done
  log "translator $id is not ready; last 30 log lines:"
  docker logs --tail 30 "$id" >&2 || log "warning: could not read translator logs for $id"
  return 1
}
start_engine() {
  local name id
  name="$(_next_name engine)"
  id="$(docker create --name "$name" --network "$1" --env LT_URL=http://lt:5000 --volume "$FIXTURES:/fixtures:ro" --volume "$HELPERS:/helpers:ro" --volume "$RUNS_DIR:/runs" "$@" --entrypoint sleep "$ENGINE_IMAGE" 7200)" || return 1
  record container "$id" "$name"
  docker start "$id" >/dev/null || return 1
  printf '%s\n' "$id"
}
_engine_run() {
  local id="$1" label="$2" input="$3" limit="$4" mode="$5"
  shift 5
  local ignore_cache=0 entry output
  if [[ "${USE_CACHE:-0}" != 1 ]]; then ignore_cache=1; fi
  local -a env_args=(-e COLUMNS=300 -e "PROBE_TRANSLATOR_LOG=/runs/$label/requests.jsonl")
  if declare -p ENGINE_ENV >/dev/null 2>&1; then
    for entry in "${ENGINE_ENV[@]}"; do
      env_args+=(-e "$entry")
    done
  fi
  if ! output="$(docker exec "${env_args[@]}" "$id" sh -c '
    label=$1; input=$2; limit=$3; mode=$4; ignore=$5; shift 5
    dir="/runs/$label"; mkdir -p "$dir" || exit 125
    start="$(date +%s.%N)"
    set -- --output "$dir" "$@" "$input"
    if [ "$ignore" = 1 ]; then set -- --ignore-cache "$@"; fi
    if [ "$mode" = default ]; then
      timeout "$limit" pdf2zh_next --lang-in en --lang-out uk --no-auto-extract-glossary --qps 8 "$@"
    else
      timeout "$limit" pdf2zh_next --clitranslator --clitranslator-command "python /helpers/translator.py" --lang-in en --lang-out uk --no-auto-extract-glossary --qps 8 "$@"
    fi > "$dir/engine.log" 2>&1
    rc=$?; end="$(date +%s.%N)"
    seconds="$(awk -v s="$start" -v e="$end" "BEGIN { printf \"%.1f\", e-s }")"
    result="RESULT label=$label rc=$rc seconds=$seconds"
    printf "%s\n" "$result" > "$dir/result.txt"; printf "%s\n" "$result"
  ' sh "$label" "$input" "$limit" "$mode" "$ignore_cache" "$@")"; then
    log "could not execute engine run $label in $id"
    return 1
  fi
  printf '%s\n' "$output"
}
engine_run() { local id="$1" label="$2" input="$3"; shift 3; _engine_run "$id" "$label" "$input" "$ENGINE_TIMEOUT_S" selected "$@"; }
engine_run_default() { _engine_run "$1" "$2" "$3" 120 default; }
claim_runs() { docker exec "$1" chown -R "$UID_GID" /runs; }
ascii_only() { local file rc=0; for file in "$@"; do if LC_ALL=C grep -q -P '[^\x00-\x7F]' "$file"; then log "non-ASCII: $file"; rc=1; fi; done; return "$rc"; }
require_row() { if ! grep -E -- "$2" "$1" >/dev/null; then log "missing row: $2 in $1"; return 1; fi; }
cleanup() {
  local rc="$?" wanted kind id name
  local containers=0 networks=0 volumes=0 failures=0
  if [[ "$PROBE_CLEANUP_DONE" == 1 ]]; then return 0; fi
  PROBE_CLEANUP_DONE=1; trap - EXIT INT TERM
  if [[ -f "$IDS_FILE" ]]; then
    for wanted in container network volume; do
      while read -r kind id name; do
        [[ "$kind" == "$wanted" ]] || continue
        case "$wanted" in
          container) containers=$((containers + 1)); if docker rm -f "$id" >/dev/null 2>&1; then log "cleanup: removed container $id ($name)"; else log "warning: failed to remove container $id ($name)"; failures=$((failures + 1)); fi ;;
          network) networks=$((networks + 1)); if docker network rm "$id" >/dev/null 2>&1; then log "cleanup: removed network $id ($name)"; else log "warning: failed to remove network $id ($name)"; failures=$((failures + 1)); fi ;;
          volume) volumes=$((volumes + 1)); if docker volume rm "$name" >/dev/null 2>&1; then log "cleanup: removed volume $name"; else log "warning: failed to remove volume $name"; failures=$((failures + 1)); fi ;;
        esac
      done < "$IDS_FILE"
    done
  fi
  log "cleanup: containers=$containers networks=$networks volumes=$volumes"
  if ((failures > 0 && rc == 0)); then rc=1; fi
  if [[ "${PROBE_KEEP_WORK:-0}" != 1 ]]; then
    rm -rf -- "$WORK_DIR" || log "warning: could not remove $WORK_DIR"
  fi
  exit "$rc"
}
trap cleanup EXIT INT TERM
