#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
    printf 'Usage: run.sh [placeholders|egress|ranges|bad-input|identity ...]\n' >&2
}

for name in "$@"; do
    case "$name" in
        placeholders|egress|ranges|bad-input|identity) ;;
        *) usage; exit 2 ;;
    esac
done

if (($#)); then
    selected=("$@")
else
    selected=(placeholders egress ranges bad-input identity)
fi

ensure_images
export PROBE_MODELS_VOLUME="$(models_volume)"

codes=()
status=0
for name in "${selected[@]}"; do
    if "$PROBE_DIR/$name.sh"; then
        code=0
    else
        code=$?
        status=1
    fi
    codes+=("$code")
    printf '[%s] %s exit=%s\n' "$(date +%H:%M:%S)" "$name" "$code"
done

{
    printf 'probe exit_code\n'
    for i in "${!selected[@]}"; do
        printf '%s %s\n' "${selected[$i]}" "${codes[$i]}"
    done
    printf 'overall %s\n' "$status"
} | tee "$OUT_DIR/run.txt"
ascii_only "$OUT_DIR/run.txt"
exit "$status"
