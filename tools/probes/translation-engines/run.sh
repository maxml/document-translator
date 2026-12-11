#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

update=0
if (( $# == 1 )) && [[ "$1" == "--update" ]]; then
  update=1
elif (( $# > 0 )); then
  printf 'usage: %s [--update]\n' "${0##*/}" >&2
  exit 2
fi

ENGINES=${ENGINES:-libretranslate bergamot opus-mt}
LT_IMAGE=${LT_IMAGE:-libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2}
LT_WAIT_S=${LT_WAIT_S:-900}
PYTHON=${PYTHON:-python3}

for engine in $ENGINES; do
  case "$engine" in
    libretranslate|bergamot|opus-mt) ;;
    *) printf 'unknown engine: %s\n' "$engine" >&2; exit 2 ;;
  esac
done

owns_work=0

stop_container() {
  if [[ -s "$WORK/libretranslate.cid" ]]; then
    id=$(cat "$WORK/libretranslate.cid")
    if docker stop "$id" >/dev/null; then
      printf 'stopped container %s\n' "$id"
    else
      printf 'failed to stop container %s\n' "$id" >&2
    fi
  fi
}

cleanup() {
  stop_container || true
  if [[ "$owns_work" == 1 ]]; then
    rm -rf -- "$WORK" || true
  fi
  return 0
}

if [[ -z "${WORK:-}" ]]; then
  WORK=$(mktemp -d)
  owns_work=1
fi
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

OUT=${OUT:-$WORK/out}
mkdir -p "$WORK" "$OUT"

run_libretranslate() {
  cid=$(docker run -d --rm -p 127.0.0.1::5000 -e LT_LOAD_ONLY=en,uk,de "$LT_IMAGE")
  printf '%s\n' "$cid" > "$WORK/libretranslate.cid"
  printf 'container id: %s\n' "$cid"
  port_lines=$(docker port "$cid" 5000/tcp)
  port=${port_lines%%$'\n'*}
  port=${port##*:}
  url="http://127.0.0.1:$port"

  start=$SECONDS
  until curl -fsS "$url/health" >/dev/null; do
    if (( SECONDS - start >= LT_WAIT_S )); then
      docker logs "$cid" > "$WORK/libretranslate.log" 2>&1 || true
      tail -n 20 "$WORK/libretranslate.log" >&2
      exit 1
    fi
    sleep 5
  done
  printf 'ready after %s s\n' "$((SECONDS - start))"

  image_id=$(docker image inspect --format '{{.Id}}' "$LT_IMAGE")
  if models_text=$(docker exec "$cid" sh -c 'cd "$HOME/.local/share/argos-translate/packages" 2>/dev/null && find . -type f -name model.bin -exec sha256sum {} +') && [[ -n "$models_text" ]]; then
    models_sorted=$(LC_ALL=C sort -k2 <<< "$models_text")
    models_sha256=$(sha256sum <<< "$models_sorted")
    models_sha256=${models_sha256%% *}
  else
    models_sha256=unavailable
  fi
  if [[ "$LT_IMAGE" == *@* ]]; then image_digest=${LT_IMAGE#*@}; else image_digest=unpinned; fi

  "$PYTHON" probe.py libretranslate --passages samples/passages.json --out "$OUT/out-libretranslate.json" --url "$url" --info "image_digest=$image_digest" --info "image_id=$image_id" --info "models_sha256=$models_sha256" --info "languages_loaded=en,uk,de"
  stop_container
  : > "$WORK/libretranslate.cid"
}

run_bergamot() {
  if [[ ! -e "$WORK/venv-bergamot/bin/python" ]]; then
    "$PYTHON" -m venv "$WORK/venv-bergamot"
  fi
  "$WORK/venv-bergamot/bin/pip" install --quiet -r requirements-bergamot.txt
  "$PYTHON" fetch_models.py --manifest bergamot-models.json --dest "$WORK/bergamot-models"
  "$WORK/venv-bergamot/bin/python" probe.py bergamot --passages samples/passages.json --out "$OUT/out-bergamot.json" --models "$WORK/bergamot-models" --info "models=en-uk 2.2, en-de 2.1"
}

run_opus_mt() {
  if [[ ! -e "$WORK/venv-opus-mt/bin/python" ]]; then
    "$PYTHON" -m venv "$WORK/venv-opus-mt"
  fi
  "$WORK/venv-opus-mt/bin/pip" install --quiet -r requirements-opus-mt.txt
  HF_HOME="$WORK/hf" "$WORK/venv-opus-mt/bin/python" probe.py opus-mt --passages samples/passages.json --out "$OUT/out-opus-mt.json"
}

for engine in $ENGINES; do
  printf '== %s ==\n' "$engine"
  case "$engine" in
    libretranslate) run_libretranslate ;;
    bergamot) run_bergamot ;;
    opus-mt) run_opus_mt ;;
  esac
done

rm -rf -- "$WORK/compare"
mkdir -p "$WORK/compare"
shopt -s nullglob
committed=(samples/out-*.json)
shopt -u nullglob
if (( ${#committed[@]} > 0 )); then
  cp -- "${committed[@]}" "$WORK/compare/"
fi
for engine in $ENGINES; do
  cp -- "$OUT/out-$engine.json" "$WORK/compare/"
done

differs=0
if "$PYTHON" summarize.py --passages samples/passages.json --samples "$WORK/compare" --check output/results.tsv; then
  :
else
  differs=1
fi
for engine in $ENGINES; do
  if ! "$PYTHON" compare_runs.py "samples/out-$engine.json" "$OUT/out-$engine.json"; then
    differs=1
  fi
done

if (( update )); then
  for engine in $ENGINES; do
    cp -- "$OUT/out-$engine.json" samples/
  done
  "$PYTHON" summarize.py --passages samples/passages.json --samples samples --write output/results.tsv --summary output/summary.tsv
  printf 'committed outputs and table replaced\n'
  exit 0
fi

if (( differs )); then
  printf 'rerun differs from the committed run; committed files left unchanged; use --update to replace them\n' >&2
  exit 1
fi
printf 'rerun matches the committed run in the non-timing columns\n'
exit 0
