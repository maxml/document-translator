#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

ENGINES=${ENGINES:-libretranslate bergamot opus-mt}
LT_IMAGE=${LT_IMAGE:-libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2}
LT_WAIT_S=${LT_WAIT_S:-900}
PYTHON=${PYTHON:-python3}
OUT=${OUT:-samples}

for engine in $ENGINES; do
  case "$engine" in
    libretranslate|bergamot|opus-mt) ;;
    *) printf 'unknown engine: %s\n' "$engine" >&2; exit 2 ;;
  esac
done

WORK=${WORK:-$(mktemp -d)}
mkdir -p "$WORK" "$OUT"

cleanup() {
  if [[ -s "$WORK/libretranslate.cid" ]]; then
    id=$(cat "$WORK/libretranslate.cid")
    docker stop "$id" >/dev/null
    printf 'stopped container %s\n' "$id"
  fi
}

run_libretranslate() {
  trap cleanup EXIT
  cid=$(docker run -d --rm -p 127.0.0.1::5000 -e LT_LOAD_ONLY=en,uk,de "$LT_IMAGE")
  printf '%s\n' "$cid" > "$WORK/libretranslate.cid"
  printf 'container id: %s\n' "$cid"
  port=$(docker port "$cid" 5000/tcp | head -n 1)
  port=${port##*:}
  url="http://127.0.0.1:$port"

  start=$SECONDS
  until curl -fsS "$url/health" >/dev/null; do
    if (( SECONDS - start >= LT_WAIT_S )); then
      docker logs "$cid" 2>&1 | tail -n 20 >&2
      exit 1
    fi
    sleep 5
  done
  printf 'ready after %s s\n' "$((SECONDS - start))"

  image_id=$(docker image inspect --format '{{.Id}}' "$LT_IMAGE")
  if models_text=$(docker exec "$cid" sh -c 'cd "$HOME/.local/share/argos-translate/packages" 2>/dev/null && find . -type f -name model.bin | sort | xargs sha256sum') && [[ -n "$models_text" ]]; then
    models_sha256=$(printf '%s\n' "$models_text" | sha256sum | cut -d' ' -f1)
  else
    models_sha256=unavailable
  fi
  if [[ "$LT_IMAGE" == *@* ]]; then image_digest=${LT_IMAGE#*@}; else image_digest=unpinned; fi

  "$PYTHON" probe.py libretranslate --passages samples/passages.json --out "$OUT/out-libretranslate.json" --url "$url" --info "image_digest=$image_digest" --info "image_id=$image_id" --info "models_sha256=$models_sha256" --info "languages_loaded=en,uk,de"
  cleanup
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

"$PYTHON" summarize.py --passages samples/passages.json --samples "$OUT" --write output/results.tsv
exit 0
