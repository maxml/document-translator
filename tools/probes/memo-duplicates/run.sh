#!/usr/bin/env bash
# Counts duplicate blocks inside each document. Without arguments it reads the committed
# samples and refreshes output/results.tsv; with paths it only prints the table for those paths.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHON="${PYTHON:-python3}"
if [ "$#" -gt 0 ]; then
  "$PYTHON" "$HERE/count.py" "$@"
else
  "$PYTHON" "$HERE/count.py" "$HERE/samples" | tee "$HERE/output/results.tsv"
fi
