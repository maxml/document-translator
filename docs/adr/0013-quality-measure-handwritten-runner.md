---
status: accepted
deciders: the project author
date: 2026-12-14
confidence: medium
---
# 0013 Quality measure: a hand-written runner with one chrF number, checked against sacrebleu

## Context and problem statement

The brief asks for one measure of translation quality that is measured and reported. This product translates with a machine translation engine and improves the draft with a model, so the number has to be computable offline, without a paid call, on a golden set of seven short English documents with a Ukrainian reference each.

What the code does today, read from `tools/eval/measure.mjs`, `tools/eval/summary.mjs` and `tools/eval/chrf.mjs`: the runner prints one quality number, chrF at corpus level against the reference, with the chrF of the untranslated input beside it as a baseline, and it prints cost per document and p50 and p95 latency. A document that is empty, unchanged, incomplete or no better than its own copy fails the run and names the document.

The ticket behind this record planned three quality figures: chrF, the pass rate of the deterministic numbers-and-identifiers check, and an uncalibrated judge score. The runner reports one of them. The numbers-and-identifiers check exists in `packages/accepted-translation` and decides, per answer, whether a block keeps its source text; the runner does not print its pass rate, and prints only the count of blocks that fell back to the source, taken from the job status. No judge exists in the code: no grader, no rubric and no model call from the runner (the run of Q6 counts the lines of the runner output that name one). So this record does not claim three figures. It records one measured figure, and the other two as not built.

The workspace this project began from has no evaluation tooling, which is a fact about the stack and not a reason for the choice.

Versions: sacrebleu 2.6.0 (registry read 2026-12-14), promptfoo 0.128.0 (registry read 2026-12-14), DeepEval 4.3.7 (registry read 2026-12-14), Ragas 0.4.4 (registry read 2026-12-14).

Five options were considered. The hand-written runner was run, and sacrebleu was run as the reference for its scorer. The three evaluation frameworks were not run.

## Decision drivers

- The measure is computable offline with no paid call and no network.
- The same rows give the same number, and the number can be recomputed from saved rows without the stack.
- One runtime for the repository: the runner is Node like the rest of the tooling, with no Python needed to produce the number.
- The score agrees with a published reference implementation of chrF to 0.001.
- A run cannot print a quality number while a document is missing or untranslated.

## Considered options

- A hand-written Node runner with our own chrF implementation, compared against sacrebleu
- sacrebleu 2.6.0 (registry read 2026-12-14) as the scorer, called from a Python script
- promptfoo 0.128.0 (registry read 2026-12-14), an evaluation framework
- DeepEval 4.3.7 (registry read 2026-12-14), an evaluation framework
- Ragas 0.4.4 (registry read 2026-12-14), an evaluation framework

## Decision outcome

Chosen option: the hand-written Node runner with our own chrF, because it runs offline in the repository's own runtime, recomputes every printed number from saved rows, gates a run on each document, and its chrF agrees with sacrebleu on all 38 inputs of the probe. The three frameworks were not run, so this is not a measured ranking of them.

- Deciding difference, Q1 and Q2: our implementation and sacrebleu agree to 0.001 on the fixed pairs, the saved golden rows and both corpus scores.
- Deciding difference, Q4: the comparison is not vacuous. The first version of our implementation, which agreed with sacrebleu to one decimal on the golden rows, is red on it.
- What would make us revisit: a need for a metric chrF cannot give (meaning, fluency), a second language pair whose scores disagree with sacrebleu, or the judge score being built.

Reported quality is therefore one figure, chrF against references. The numbers-and-identifiers pass rate and a judge score are not reported (Q6).

### Consequences

- Good, one command prints the number, and `--from` recomputes it from saved rows with no stack (Q5).
- Good, the implementation is checked against a reference and the check goes red on a known defect (Q1, Q4).
- Bad, we own the implementation, and the first version of it had three defects that a check to one decimal did not see (Q4).
- Bad, the reference check needs Python and sacrebleu, which the rest of the repository does not use (Q1).
- Bad, chrF rewards character overlap: it cannot tell a wrong word with the same letters from a right one, and it says nothing about meaning or fluency (D2).
- Bad, no judge score and no pass rate of the numbers check are reported, so a number lost in an accepted answer is not visible in the quality figure (Q6).

### Measured rows for the choice

- Q1: `inputs compared: 38`; `inputs at or over the tolerance: 0`; `largest difference: 0.000000`, under `tolerance: 0.001`.
- Q2: `corpus of the golden documents: ours 59.2447 sacrebleu 59.2447`.
- Q3: `corpus of the fixed pairs: ours 64.7704 sacrebleu 64.7704`.
- Q4: with the first version of the implementation, `inputs at or over the tolerance: 14` and `largest difference: 53.612233`, so the comparison goes red.
- Q5: the runner prints `quality (chrF): 59.2 on n=7` and `copy baseline: 8.1` from the saved rows.

### Measured rows against the choice

- Q4: the first version averaged the F-score of each order, removed white space with the JavaScript class and counted hypothesis n-grams of an order the reference lacks; it was `reference-prefix-of-hypothesis: ours 70.0474 sacrebleu 72.6365`, which is 2.6 points off, with the golden score still equal at one decimal.
- Q6: `lines of the runner output that name a judge score: 0` and `lines of the runner output that name a pass rate of the numbers check: 0`, so the runner reports one figure and not three.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-060; promptfoo, DeepEval and Ragas were not run: what they give out of the box, what they cost to run offline and how they treat a missing network were not read against our drivers
- D2: exposed (yes); ticket: DT-060; metrics other than chrF (a learned metric, human reading, a judge model) were not compared, so how well chrF ranks two pipelines on this data is not known
- D3: exposed (yes); ticket: DT-060; the judge score and the pass rate of the numbers check are not reported by the runner
- D4: exposed (no); ticket: DT-060; chrF with word n-grams and the smoothing options of sacrebleu were not run, and the chosen figure does not use them
- D5: exposed (yes); ticket: DT-060; language pairs other than English to Ukrainian and text other than the golden set were not compared with the reference

## Pros and cons of the options

### A hand-written Node runner with our own chrF

- Good, offline, one runtime, recomputable from saved rows, and a run gated per document (Q5).
- Bad, we own the implementation and its agreement with the reference has to be kept by a test (Q1, Q4).

### sacrebleu as the scorer, called from Python

- Good, a published reference implementation, and the probe shows it gives the numbers our module now gives (Q1).
- Bad, it adds a second runtime to the evaluation path, and the runner, its gates and its saved rows would have to be Python as well.
- Rejected because: it was run only as the reference, it would put Python on the path that produces the reported number against the driver of one runtime, and our module reaches its scores.

### promptfoo

- Good, a framework for running model prompts against assertions, not run here.
- Bad, how it scores a translation without a model call and how it behaves offline were not read against our questions (D1).
- Rejected because: none of the drivers could be confirmed for it, since it was not run.

### DeepEval

- Good, a library of model-graded and rule-based metrics, not run here.
- Bad, its metrics that need a judge model go against the driver of no paid call, and it adds a Python runtime (D1).
- Rejected because: it was not run, and its judge metrics need a paid call that the driver rules out for the reported number.

### Ragas

- Good, metrics for retrieval and generation pipelines, not run here.
- Bad, its metrics are aimed at question answering over retrieved text and not at translation against a reference, and it adds a Python runtime (D1).
- Rejected because: it was not run, and nothing read about it fits a reference translation metric.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Does tools/eval/chrf.mjs agree with sacrebleu to 0.001 on the fixed pairs and the saved golden rows | hand-written runner | `inputs compared: 38`; `inputs at or over the tolerance: 0`; `largest difference: 0.000000`; `tolerance: 0.001` | run-output.txt:inputs compared; run-output.txt:inputs at or over; run-output.txt:largest difference; run-output.txt:tolerance: |
| Q2 Do the corpus scores of the seven golden documents agree | hand-written runner | `corpus of the golden documents: ours 59.2447 sacrebleu 59.2447` | run-output.txt:corpus of the golden documents |
| Q3 Do the corpus scores of the fixed pairs agree, where a short reference sits beside a longer hypothesis | hand-written runner | `corpus of the fixed pairs: ours 64.7704 sacrebleu 64.7704` | run-output.txt:corpus of the fixed pairs |
| Q4 Does the comparison go red on the first version of the implementation (run.sh --before-fix) | hand-written runner | `inputs at or over the tolerance: 14`; `largest difference: 53.612233`; `reference-prefix-of-hypothesis: ours 70.0474 sacrebleu 72.6365 difference 2.589014` | before-fix-run-output.txt:inputs at or over; before-fix-run-output.txt:largest difference; before-fix-run-output.txt:reference-prefix-of-hypothesis |
| Q5 What does the runner print for the saved rows of the engine run | hand-written runner | `quality (chrF): 59.2 on n=7`; `copy baseline: 8.1` | measure-saved-rows.txt:quality (chrF); measure-saved-rows.txt:copy baseline |
| Q6 Does the runner name a judge score or a pass rate of the numbers check in what it prints | hand-written runner | `lines of the runner output that name a judge score: 0`; `lines of the runner output that name a pass rate of the numbers check: 0` | measure-saved-rows.txt:name a judge score; measure-saved-rows.txt:name a pass rate |

## Not tested

- The three evaluation frameworks: promptfoo, DeepEval and Ragas were not run.
- chrF++ (word n-grams) and the smoothing options of sacrebleu.
- Agreement on text outside the 38 inputs, and on language pairs other than English to Ukrainian.
- Whether chrF ranks two pipelines the way a fluent reader would: the references were written by an AI executor and not read by a fluent human reader.
- Any judge model, and any calibration against human labels.

## Known differences not measured

- D1: promptfoo, DeepEval and Ragas: what they give out of the box, their cost to run offline and their treatment of a missing network were not read against our drivers.
- D2: other metrics than chrF: a learned metric, human reading and a judge model were not compared with it.
- D3: the pass rate of the numbers-and-identifiers check and the judge score: planned, not reported by the runner.
- D4: chrF with word n-grams and the smoothing options of sacrebleu.
- D5: other language pairs and text other than the golden set.

## Reproduce

Run `tools/probes/chrf/run.sh`. The committed output of the quoted run is under `tools/probes/chrf/output/`: `run-output.txt` (the comparison), `sacrebleu-scores.json` (the reference scores), `measure-saved-rows.txt` (what the runner prints for the saved rows) and, from `tools/probes/chrf/run.sh --before-fix`, `before-fix-run-output.txt` (the mutant: the first version of the implementation).

Every row of the results table that quotes a number names, in its Output cell, the lines of the committed output that hold it. The reference runs in a Python virtual environment of its own, created by the script; nothing is installed system-wide. The probe is light, so it has no load check. Package versions were taken from the registry: registry read 2026-12-14.

The same comparison runs as a test, `tools/eval/chrf.spec.mjs`, which fails when any difference reaches 0.001 and when the first version stops being red.

## Links

- DECISIONS.md, "Translation quality" and "Measurement harness: one command, one quality number"
- `tools/probes/chrf/README.md`
