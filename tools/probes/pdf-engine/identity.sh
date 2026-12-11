#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# Probe: what the engine passes to the translator command, and how its timeout behaves.
RI="$HELPERS/report-identity.mjs"
IDF="$OUT_DIR/identity.txt"
emit() { printf '%s\n' "$*" | tee -a "$IDF"; }
rc_of() { sed -n 's/.*rc=\([0-9]*\).*/\1/p' "$RUNS_DIR/$1/result.txt" | awk '!seen {print; seen=1}'; }
has_pdf() { compgen -G "$RUNS_DIR/$1/*.pdf" >/dev/null; }
num_max() { awk -F= -v k="$2" '$1==k && $2+0>m {m=$2+0} END{print m+0}' <<<"$1"; }
field1() { sed -n "s/^$2=//p" <<<"$1" | awk '!seen {print; seen=1}'; }

ENGINE_ENV=()
mkdir -p "$OUT_DIR" "$SAMPLES_DIR/identity"
ensure_images
net=$(new_network identity internal)
start_translator "$net"
eng=$(start_engine "$net")
docker exec "$eng" env | sed 's/=.*//' | sort -u > "$WORK_DIR/baseline-env.txt"
wait_load

# Part A
engine_run "$eng" identity-1 /fixtures/short.pdf
engine_run "$eng" identity-2 /fixtures/short.pdf
claim_runs "$eng"
L1="$RUNS_DIR/identity-1/requests.jsonl"
L2="$RUNS_DIR/identity-2/requests.jsonl"
{
  node "$RI" identity run1 "$WORK_DIR/baseline-env.txt" "$L1"
  node "$RI" identity run2 "$WORK_DIR/baseline-env.txt" "$L2"
  echo "[two runs]"
  node "$RI" compare "$L1" "$L2"
} | tee "$IDF"
cp "$L1" "$SAMPLES_DIR/identity/run1-requests.jsonl"
cp "$L2" "$SAMPLES_DIR/identity/run2-requests.jsonl"

# Part B
emit "[translator-timeout]"
wait_load
ENGINE_ENV=(PROBE_SLEEP_SECONDS=75 PROBE_SLEEP_SKIP=Hello)
engine_run "$eng" timeout-default /fixtures/tiny.pdf
claim_runs "$eng"
d="$RUNS_DIR/timeout-default"
t=$(node "$RI" timeout "$d/requests.jsonl")
setting=$(docker exec "$eng" python -c 'from pdf2zh_next.config.translate_engine_model import CLISettings as C; print(C.model_fields["clitranslator_timeout"].default)' | tail -n 1)
emit "default_timeout_seconds=$setting"
emit "observed_last_tick_seconds=$(field1 "$t" timeout_seconds)"
emit "attempts_per_string=$(num_max "$t" attempts)"
emit "engine_exit_code=$(rc_of timeout-default)"
pdf=absent; has_pdf timeout-default && pdf=present
emit "output_pdf_after_timeout=$pdf"
mono=$(compgen -G "$d/*.mono.pdf" | sort | awk '!seen {print; seen=1}' || true)
if [[ -z "$mono" ]]; then what="no output"
else
  n=$(pdftotext -enc UTF-8 "$mono" - 2>/dev/null | LC_ALL=C.UTF-8 grep -c -P '[\x{0400}-\x{04FF}]' || true)
  if [[ "${n:-0}" == 0 ]]; then what="source text kept"; else what=translated; fi
fi
emit "output_text_after_timeout=$what"

# B2: raise the timeout above the sleep time
ENGINE_ENV=(PROBE_SLEEP_SECONDS=65 PROBE_SLEEP_SKIP=Hello)
engine_run "$eng" timeout-raised /fixtures/tiny.pdf --clitranslator-timeout 90
claim_runs "$eng"
t=$(node "$RI" timeout "$RUNS_DIR/timeout-raised/requests.jsonl")
emit "setting=--clitranslator-timeout"
emit "raised_run_answered=$(num_max "$t" answered)"
emit "raised_run_attempts=$(num_max "$t" attempts)"

# B3: largest accepted value
ENGINE_ENV=()
engine_run "$eng" timeout-301 /fixtures/tiny.pdf --clitranslator-timeout 301
engine_run "$eng" timeout-300 /fixtures/tiny.pdf --clitranslator-timeout 300
claim_runs "$eng"
rc300=$(rc_of timeout-300); rc301=$(rc_of timeout-301)
ok="not confirmed"
if [[ "$rc300" == 0 ]] && has_pdf timeout-300 && { [[ "$rc301" != 0 ]] || ! has_pdf timeout-301; }; then ok=300; fi
emit "largest_value_accepted=$ok"
msg=$(sed 's/\x1b\[[0-9;]*[A-Za-z]//g' "$RUNS_DIR/timeout-301/engine.log" 2>/dev/null | awk '/less than or equal|300|Input should be/ && !seen {print; seen=1}' | tr '\t' ' ' | LC_ALL=C tr -cd '\40-\176' | tr -s ' ' | sed 's/^ //;s/ $//' | cut -c1-110 || true)
emit "value_301_message=${msg:-none}"

# Part C
missing=0
rows=('^\[run1\]$' '^\[run2\]$' '^max_in_flight=[0-9]+$' '^same_string_set=(yes|no)$'
      '^default_timeout_seconds=[0-9]+$' '^observed_last_tick_seconds=[0-9]+$' '^setting=--clitranslator-timeout$'
      '^largest_value_accepted=300$' '^output_text_after_timeout=source text kept$' '^attempts_per_string=3$'
      '^engine_exit_code=0$' '^output_pdf_after_timeout=present$')
for re in "${rows[@]}"; do
  require_row "$IDF" "$re" || { log "missing required row: $re"; missing=1; }
done
ascii_only "$IDF" || { log "identity.txt is not ASCII"; missing=1; }
[[ "$missing" == 0 ]] || exit 1
exit 0
