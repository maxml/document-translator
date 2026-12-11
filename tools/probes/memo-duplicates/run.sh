#!/usr/bin/env bash
# Counts duplicate blocks for the requested paths, or checks the committed result.
# The committed result is replaced only when run with --update.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHON="${PYTHON:-python3}"
if [ "$#" -gt 0 ] && { [ "$#" -ne 1 ] || [ "$1" != "--update" ]; }; then
  "$PYTHON" "$HERE/count.py" "$@"
  exit
fi

update=0
if [ "$#" -eq 1 ]; then
  update=1
fi

scratch="$(mktemp -d)"
trap 'rm -rf -- "$scratch"' EXIT

"$PYTHON" "$HERE/count.py" "$HERE/samples" > "$scratch/results.tsv"
cat "$scratch/results.tsv"

if cmp -s "$scratch/results.tsv" "$HERE/output/results.tsv"; then
  printf '%s\n' "count matches the committed result"
  exit 0
fi

if [ "$update" -eq 1 ]; then
  cp "$scratch/results.tsv" "$HERE/output/results.tsv"
  printf '%s\n' "committed result replaced"
  exit 0
fi

printf '%s\n' "count differs from the committed result; committed file left unchanged; use --update to replace it" >&2
diff "$HERE/output/results.tsv" "$scratch/results.tsv" >&2 || true
exit 1
