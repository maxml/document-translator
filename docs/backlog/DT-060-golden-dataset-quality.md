---
id: DT-060
title: Measure translation quality on a golden dataset
status: proposed
priority: P0
size: M
risk: low
epic: EP-07
depends_on: [DT-019, DT-080]
owns: [tools/eval/**, docs/evidence/quality/**, packages/config/src/slices/weak-pairs.ts, docs/decisions/DT-060.md, docs/prompts/DT-060.md]
must_not_touch: [apps/**]
---
## Goal

The repository reports one translation quality number that anyone can recompute from raw data, with two supporting measures next to it, and shows how much the improvement stage adds over machine translation alone.

## Context

The brief: "Pick one measure of translation quality, measure it, and report the number. A crude honest metric beats a sophisticated unmeasured one." It also lists "a language pair the model handles badly" under failure handling.

The reported number is chrF against reference translations (ADR 0013). One overlap metric does not establish quality on its own, so two more measures sit beside it: the pass rate of the deterministic numbers-and-identifiers check (DT-058), and a score from a language model judge on a written rubric.

DECISIONS.md, "An uncalibrated judge": the judge is a model from a different family than the model it scores, and it has no calibration against human labels. Its score compares two versions of the pipeline on the same data and is no absolute grade.

A pair the engine handles badly must show at run time and not only in a report. The summary of a run therefore produces the list of weak pairs as a config slice, and the service warns a user who submits a job for a listed pair (the warning itself is rendered by the status resource and the interface from that slice).

The paid run costs money and depends on an outside provider, so it never runs in CI. CI runs the free graders on recorded outputs only.

## Acceptance

A1. The system shall compute chrF for every item of the dataset against its reference and report the corpus score per language pair as the published quality number, and the implementation shall differ from the reference implementation by less than 0.001 on a fixed sample stored in the repository. → test: tools/eval/src/chrf.spec.ts::chrF matches the reference implementation on the fixed sample

A2. The system shall report, next to chrF and per language pair, the pass rate of the numbers-and-identifiers check and the judge score on the rubric, and every table and file that shows the judge score shall label it as uncalibrated. → test: tools/eval/src/report.spec.ts::the report carries three measures and labels the judge as uncalibrated

A3. If the spend switch or the spend ceiling is missing from the environment, then the system shall refuse to start a paid run before any provider call, and while a paid run is in progress it shall stop before the call that would pass the ceiling. → test: tools/eval/src/spend-guard.spec.ts::a paid run without the switch makes no call and a run stops at the ceiling

A4. While running in CI, the system shall run only the free graders on recorded outputs and open no connection to a non-local host. → command: `pnpm nx test eval` with the provider key unset and the network guard on exits 0

A5. The system shall keep a dataset that covers transcripts with timestamps, Markdown with tables and code, and text extracted from PDF, for each language pair baked into the engine, with the source of each item and its reference recorded in a manifest. → test: tools/eval/src/dataset.spec.ts::every baked language pair has items of all three kinds with a reference

A6. When a run finishes, the system shall write one raw row per item and measure under `docs/evidence/quality/`, and a recompute command shall produce the published numbers from those rows alone, with no provider and no engine. → command: `node tools/eval/recompute.mjs docs/evidence/quality/<run>` prints the same per-pair numbers as the run's summary file and exits 0

A7. The system shall run each item twice, as machine translation only and as machine translation plus the improvement stage, and report both columns and their difference for each of the three measures. → test: tools/eval/src/compare.spec.ts::the report has a before and an after column for each measure

A8. If a language pair scores under the stated floor on chrF or on the check pass rate, then the system shall list it in the summary as a weak pair with its numbers and write it into `packages/config/src/slices/weak-pairs.ts`, and a job submitted for a listed pair shall carry the warning `weak_language_pair` with the pair's numbers in its status resource. → test: tools/eval/src/weak-pairs.int.spec.ts::a pair under the floor is listed, written to the slice and shown as a warning on a submitted job

## Test plan

Unit tests cover the graders, the report and the guards on small recorded outputs kept in `tools/eval/fixtures/`. The reference implementation's scores for the fixed sample are stored as numbers, so the comparison in A1 needs no extra runtime.

The paid run is started by hand with the switch and the ceiling set. It uses the real engine and the real provider for the improvement stage, and a model from a different family for the judge, named in the run's summary. Its raw rows and summary are committed under `docs/evidence/quality/`; DT-071 takes the numbers into DECISIONS.md and DT-099 recomputes them.

A6 is the reader test for the raw rows as a durable record. A8 is the reader test for the weak pair list: the slice is read by the running service, and the test submits a job through the public API with the engine fake and finds the warning.

Mutation for A8: write the summary and leave the slice empty; the integration test goes red on the missing warning.

Mutation for A3: default the spend switch to on; the guard test goes red.

Mutation for A4: let the judge grader run when a key is present in CI; the network guard fails the suite.

Mutation for A6: compute the summary from in-memory results and skip the rows; the recompute command prints different numbers or none.

## Out of scope

Calibrating the judge against human labels. Any change to the pipeline to raise a score. Running the evaluation as a gate on pull requests. Latency and cost numbers (DT-061, DT-064).

## Open questions

- Size of the dataset. Default: 20 to 30 items per language pair, drawn from public documents and public videos with permissive terms, with references written or corrected by a fluent reader and marked as such in the manifest.
- The floor for a weak pair. Default: a check pass rate under 95 percent or a chrF more than 10 points under the median of the pairs, fixed in the eval configuration before the first paid run; a first run in which every pair or no pair falls under it would be the reason to revise it, with the date.
- Who writes the references for Ukrainian. Default: a fluent reader writes or corrects each one and the manifest records that, since the references decide the number.
- Whether a weak pair is refused or only warned about. Default: warned about, because a flawed translation with its flags is still useful to this audience; a pair whose check pass rate is under half would be removed from the engine's list instead.
