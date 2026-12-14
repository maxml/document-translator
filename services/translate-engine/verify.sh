#!/usr/bin/env bash
set -euo pipefail

# Static consistency check of the translate-engine service files.
# No Docker and no network. Every path is derived from this script's location.
ENGINE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd "$ENGINE_DIR/../.." && pwd -P)"
DOCKERFILE="$ENGINE_DIR/Dockerfile"
LOCK="$ENGINE_DIR/models.lock"
COMPOSE="$ROOT/compose/translate-engine.yml"
IMAGE_RE='^libretranslate/libretranslate@sha256:[0-9a-f]{64}$'
HEX64_RE='^[0-9a-f]{64}$'
NAME_RE='^[A-Za-z0-9._-]+\.(argosmodel|onnx)$'
UPDATE_RE='LT_UPDATE_MODELS[[:space:]]*[=:][[:space:]]*['"'"'"]?(true|1|yes|on)'
FAILS=0
DIGESTS=()

fail() {
  echo "verify: $*" >&2
  FAILS=$((FAILS + 1))
}

check_file() {
  if [[ ! -f "$1" ]]; then
    fail "missing file: $1"
    return 1
  fi
  if [[ ! -s "$1" ]]; then
    fail "empty file: $1"
    return 1
  fi
  return 0
}

# Check 2: every engine image reference is pinned by a full digest.
check_pins() {
  local file="$1" label="$2" refs ref
  refs="$(grep -oE 'libretranslate/libretranslate[^[:space:]"'"'"',]*' "$file" || true)"
  if [[ -z "$refs" ]]; then
    fail "$label: no reference to libretranslate/libretranslate found"
    return 0
  fi
  while IFS= read -r ref; do
    if [[ "$ref" =~ $IMAGE_RE ]]; then
      DIGESTS+=("${ref#*@}")
    else
      fail "$label: image reference is not pinned by a full sha256 digest: $ref"
    fi
  done <<< "$refs"
}

# Check 2b: every build stage of the Dockerfile starts from the pinned digest.
check_from() {
  local file="$1" from_lines line ref expected_from uses_base=0
  local arg_count arg_line first_from_line arg_number from_number arg_value
  expected_from='FROM ${BASE_IMAGE}'
  from_lines="$(grep -E '^[[:space:]]*[Ff][Rr][Oo][Mm][[:space:]]' "$file" || true)"
  if [[ -z "$from_lines" ]]; then
    fail "Dockerfile has no FROM line"
  else
    while IFS= read -r line; do
      if [[ "$line" == "$expected_from" ]]; then
        uses_base=1
      elif [[ "$line" == FROM\ * ]]; then
        ref="${line#FROM }"
        if [[ ! "$ref" =~ $IMAGE_RE ]]; then
          fail "Dockerfile: FROM line does not use the pinned image digest: $line"
        fi
      else
        fail "Dockerfile: FROM line does not use the pinned image digest: $line"
      fi
    done <<< "$from_lines"
  fi

  if [[ $uses_base -eq 1 ]]; then
    arg_count="$(grep -cE '^ARG BASE_IMAGE=' "$file" || true)"
    arg_line="$(grep -nE -m 1 '^ARG BASE_IMAGE=' "$file" || true)"
    first_from_line="$(grep -nE -m 1 '^[[:space:]]*[Ff][Rr][Oo][Mm][[:space:]]' "$file" || true)"
    if [[ "$arg_count" -ne 1 ]] || [[ -z "$arg_line" ]] || [[ -z "$first_from_line" ]]; then
      fail "Dockerfile: BASE_IMAGE must be declared once before FROM with the pinned digest"
    else
      arg_number="${arg_line%%:*}"
      from_number="${first_from_line%%:*}"
      arg_value="${arg_line#*=}"
      if [[ "$arg_number" -ge "$from_number" ]] || [[ ! "$arg_value" =~ $IMAGE_RE ]]; then
        fail "Dockerfile: BASE_IMAGE must be declared once before FROM with the pinned digest"
      fi
    fi
  fi
}

# Check 3: all digests found in both files are the same one.
check_digests() {
  local unique
  if [[ ${#DIGESTS[@]} -gt 0 ]]; then
    unique="$(printf '%s\n' "${DIGESTS[@]}" | sort -u | wc -l)"
    if [[ "$unique" -gt 1 ]]; then
      fail "Dockerfile and compose file reference different image digests"
    fi
  fi
}

# Checks 4 and 5: no :latest, no LT_UPDATE_MODELS enabled.
check_text() {
  if grep -qF ':latest' "$1"; then fail "$2 contains the text :latest"; fi
  if grep -qiE "$UPDATE_RE" "$1"; then fail "$2 sets LT_UPDATE_MODELS to a true value"; fi
}

# Check 6: models.lock format.
check_lock() {
  local line n=0 seen=" "
  local -a f
  while IFS= read -r line || [[ -n "$line" ]]; do
    f=()
    read -r -a f <<< "$line"
    if [[ ${#f[@]} -eq 0 || "${f[0]}" == "#"* ]]; then
      continue
    fi
    n=$((n + 1))
    if [[ ${#f[@]} -ne 3 ]]; then
      fail "models.lock entry $n does not have exactly three fields: $line"
      continue
    fi
    [[ "${f[0]}" =~ $HEX64_RE ]] || fail "models.lock entry $n has an invalid sha256: ${f[0]}"
    [[ "${f[1]}" =~ $NAME_RE ]] || fail "models.lock entry $n has an invalid file name: ${f[1]}"
    [[ "${f[2]}" == "https://"* ]] || fail "models.lock entry $n address does not start with https://: ${f[2]}"
    case "$seen" in
      *" ${f[1]} "*) fail "models.lock lists the file name twice: ${f[1]}" ;;
    esac
    seen="$seen${f[1]} "
  done < "$LOCK"
  if [[ $n -eq 0 ]]; then fail "models.lock has no entries"; fi
}

# Check 7: the Dockerfile seal matches models.lock.
check_seal() {
  local line expected actual count
  if ! grep -qF 'models.lock' "$DOCKERFILE"; then
    fail "Dockerfile does not mention models.lock"
  fi
  count="$(grep -cE '^ARG MODELS_LOCK_SHA256=[0-9a-f]{64}$' "$DOCKERFILE" || true)"
  if [[ "$count" -ne 1 ]]; then
    fail "Dockerfile must have exactly one ARG MODELS_LOCK_SHA256=<64 hex> line (found $count)"
    return 0
  fi
  line="$(grep -E '^ARG MODELS_LOCK_SHA256=[0-9a-f]{64}$' "$DOCKERFILE")"
  expected="${line#ARG MODELS_LOCK_SHA256=}"
  actual="$(sha256sum "$LOCK" | awk '{print $1}')"
  if [[ "$expected" != "$actual" ]]; then
    fail "MODELS_LOCK_SHA256 in Dockerfile ($expected) does not match models.lock ($actual)"
  fi
}

D_OK=0
L_OK=0
C_OK=0
if check_file "$DOCKERFILE"; then D_OK=1; fi
if check_file "$LOCK"; then L_OK=1; fi
if check_file "$COMPOSE"; then C_OK=1; fi
if [[ $D_OK -eq 1 ]]; then
  check_pins "$DOCKERFILE" "Dockerfile"
  check_from "$DOCKERFILE"
  check_text "$DOCKERFILE" "Dockerfile"
fi
if [[ $C_OK -eq 1 ]]; then
  check_pins "$COMPOSE" "compose file"
  check_text "$COMPOSE" "compose file"
fi
check_digests
if [[ $L_OK -eq 1 ]]; then
  check_lock
fi
if [[ $D_OK -eq 1 && $L_OK -eq 1 ]]; then
  check_seal
fi
if [[ $FAILS -gt 0 ]]; then
  exit 1
fi
echo "verify: ok"
