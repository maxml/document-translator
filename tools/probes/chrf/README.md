# Probe: chrF against sacrebleu

Measures whether `tools/eval/chrf.mjs`, the one quality measure of this repository, gives the same number as sacrebleu 2.6.0 (default `CHRF()`: character n-grams of order 1 to 6, no word n-grams, beta 2, white space removed) to 0.001. Feeds record 0013.

Rerun: `tools/probes/chrf/run.sh`. It makes a Python virtual environment of its own (`CHRF_VENV`, default `.venv` in this folder) and installs the pinned sacrebleu there, never system-wide. The run is light, so it has no load check. The committed output of the quoted run is under `output/`.

- `pairs.json`: 29 fixed hypothesis and reference pairs: Ukrainian and English sentences and paragraphs, strings shorter than the longest n-gram order, repeated characters, word order, changed numbers, a code span, a Markdown fragment, case, punctuation, Chinese text, a character outside the basic plane, a decomposed hypothesis, and white space of several kinds (no-break and ideographic spaces, the separator controls U+001C to U+001F, the next line U+0085, a zero width space, a byte order mark).
- The seven saved rows of the engine run in `docs/evidence/quality/engine-alone-20261212/rows.json`, each scored against its golden reference, and the corpus score of each of the two sets.
- `reference.py` scores all of it with sacrebleu and writes `output/sacrebleu-scores.json`; `compare-cli.mjs` scores the same inputs with our module, prints one line per input with the absolute difference, and exits 1 when any difference is 0.001 or more.
- The text is given to sacrebleu after NFC normalisation. Our implementation normalises to NFC itself and sacrebleu does not; that is the one difference kept on purpose, so the input of the reference carries it and the comparison does not hide it.

Mutation: `tools/probes/chrf/run.sh --before-fix` judges `before-fix/chrf.mjs`, the first version of the implementation kept unchanged, and passes only when the comparison goes red on it (`output/before-fix-run-output.txt`). The same two checks run as a test in `tools/eval/chrf.spec.mjs`.

## Limits of what was measured

- 38 fixed inputs, one reference implementation and one language pair of real data. Agreement on them is not a proof for all text.
- sacrebleu was run with its default settings only; chrF++ (word n-grams) and the smoothing options were not run.
- The saved rows come from one engine run.
