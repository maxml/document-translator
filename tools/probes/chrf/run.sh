#!/usr/bin/env bash
# Probe: does tools/eval/chrf.mjs give the same chrF as sacrebleu, to 0.001?
# Scores a fixed set of pairs and the seven saved golden documents with both implementations and prints the
# difference per input. Exits 1 when any difference is 0.001 or more.
#
#   tools/probes/chrf/run.sh               judge tools/eval/chrf.mjs; writes output/sacrebleu-scores.json and output/run-output.txt
#   tools/probes/chrf/run.sh --before-fix  judge the first version of chrf.mjs (before-fix/chrf.mjs), the mutant, which
#                                          must come out red; writes output/before-fix-run-output.txt and exits 0 only
#                                          when the comparison went red, as it must
#
# The reference runs in a Python virtual environment of its own (CHRF_VENV, default .venv in this folder), never
# installed system-wide. The run is light (well under a second of computing), so it has no load check.

set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
venv="${CHRF_VENV:-$here/.venv}"
rows="$repo/docs/evidence/quality/engine-alone-20261212/rows.json"
golden="$repo/tools/eval/golden"

mode="current"
case "${1:-}" in
  "") ;;
  --before-fix) mode="before-fix" ;;
  *) echo "usage: run.sh [--before-fix]" >&2; exit 2 ;;
esac

if [ ! -x "$venv/bin/python" ]; then
  python3 -m venv "$venv"
fi
if ! "$venv/bin/python" -c 'import sacrebleu' >/dev/null 2>&1; then
  "$venv/bin/pip" install --quiet -r "$here/requirements.txt"
fi

mkdir -p "$here/output"
"$venv/bin/python" -I "$here/reference.py" "$here/pairs.json" "$rows" "$golden" > "$here/output/sacrebleu-scores.json"

status=0
if [ "$mode" = "current" ]; then
  node "$here/compare-cli.mjs" "$here/pairs.json" "$rows" "$golden" "$here/output/sacrebleu-scores.json" | tee "$here/output/run-output.txt" || status=$?
  # What the runner itself reports for the saved rows of the engine run, and whether it names a judge score or a pass
  # rate of the numbers check anywhere in what it prints.
  (cd "$repo" && node tools/eval/measure.mjs --from docs/evidence/quality/engine-alone-20261212) > "$here/output/measure-saved-rows.txt" 2>&1 || status=$?
  {
    echo "lines of the runner output that name a judge score: $(grep -ci 'judge' "$here/output/measure-saved-rows.txt" || true)"
    echo "lines of the runner output that name a pass rate of the numbers check: $(grep -ci 'pass rate' "$here/output/measure-saved-rows.txt" || true)"
  } >> "$here/output/measure-saved-rows.txt"
  cat "$here/output/measure-saved-rows.txt"
  exit "$status"
fi

node "$here/compare-cli.mjs" "$here/pairs.json" "$rows" "$golden" "$here/output/sacrebleu-scores.json" "$here/before-fix/chrf.mjs" | tee "$here/output/before-fix-run-output.txt" || status=$?
if [ "$status" -eq 1 ]; then
  echo "mutant: the comparison went red on the first version, as it must"
  exit 0
fi
echo "mutant: the comparison did NOT go red on the first version" >&2
exit 1
