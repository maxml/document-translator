---
id: DT-012
title: Record how a long document is split into units and kept coherent across the seams
status: proposed
priority: P1
size: M
risk: low
epic: EP-01
depends_on: [DT-002]
owns: [docs/adr/0019-*, tools/probes/unit-size/**, docs/research/unit-size/**, docs/decisions/DT-012.md, docs/prompts/DT-012.md]
must_not_touch: [apps/**, packages/**, services/**]
---
## Goal

The answer to the brief's question "how do you translate a document that doesn't fit in one context window, and keep it coherent across the seams" is a record with a measured unit size limit and a stated mechanism for coherence.

## Context

DECISIONS.md, "Machine translation does the translating, the LLM improves it", changes what the question means here. The translating is done by a machine translation engine that segments sentences itself and translates each without its neighbours, so no context window is filled with the document. What can still go wrong is different: a very long sentence without punctuation (auto captions) that the engine truncates or garbles, and terminology that drifts from one unit to the next because the engine does not remember its own choices.

Advice written for retrieval carries over only in part. Boundaries that follow structure and sentences carry over. Overlap between chunks does not: overlapping text would be translated twice and appear twice in the output.

"No limit on the engine's API" was observed. That says nothing about the limit of the model input behind it. The limit used by the unit splitter (DT-023) and the thresholds of the length-ratio check (DT-058) come from the run this ticket makes, so both depend on this ticket: a 5000-character sentence with no punctuation is sent through the engine, and the output is checked for coverage of the input by length ratio and by the numbers-and-identifiers check.

Coherence across units is carried by the improvement stage (DT-080) through a document-level term sheet, and by the glossary (DT-096). The record says which seam problems each of them addresses and which remain.

## Acceptance

A1. The system shall contain accepted record 0019 that passes the checker from DT-002 and compares: splitting by size alone, splitting by structure with a sentence-safe and word-safe fallback, and sending the whole document as one request. → command: `node tools/adr/check.mjs` exits 0 and lists 0019 as accepted

A2. When `tools/probes/unit-size/run.sh` is run, the system shall send unpunctuated inputs of increasing length up to 5000 characters through the pinned engine and print, per length, the output-to-input length ratio and the result of the numbers-and-identifiers check. → command: `tools/probes/unit-size/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0019` reports no difference

A3. The system shall state in record 0019 the hard maximum of a unit in characters and the length-ratio thresholds, each derived from the rows printed by A2, and the same values shall be the defaults in `packages/config/src/slices/units.ts` (DT-023) and `packages/config/src/slices/translate.ts` (DT-058). → command: `node tools/adr/check.mjs --require 0019 unit-maximum,ratio-thresholds` exits 0, and `node tools/probes/unit-size/compare-defaults.mjs` exits 0

A4. The system shall state in record 0019 why overlap between units is rejected for translation, with the duplicate-output argument. → command: `node tools/adr/check.mjs --require 0019 no-overlap` exits 0

A5. The system shall state in record 0019 how a boundary is chosen in a transcript without punctuation (word boundaries, with timing kept per segment), with the measured punctuation rate of the sample caption tracks. → command: `node tools/adr/check.mjs --require 0019 unpunctuated-boundary` exits 0

A6. The system shall state in record 0019 which seam problems are handled and by what (terminology by the term sheet and the glossary, names by the improvement stage) and which are not handled (pronoun and tense agreement across units), so the limit of the design is declared. → command: `node tools/adr/check.mjs --require 0019 seams-handled,seams-not-handled` exits 0

## Test plan

The research report behind this ticket, with its sources, is kept under `docs/research/unit-size/` and is listed with the rerun command of its probe by the research index (DT-002 A4). Before the files this ticket brings in are committed, the entry gate of DT-002 is run on them (`node tools/adr/entry-gate.mjs <paths>`, DT-002 A4), and its output is committed in `docs/decisions/DT-012.md`. Output of the run that holds translated text sits under `tools/probes/unit-size/samples/`, which this ticket lists in `docs/sample-paths/DT-012.json`; the record quotes ratios and results and no translated text.

The probe starts the engine container pinned by the digest the earlier runs used for the translation engine (`sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2`, the one DT-014 states), which is written in the script, records the container id and stops it by that id. Inputs are generated by the script from a committed seed, so the run is repeatable.

`compare-defaults.mjs` in A3 is the reader test for the record: it reads the values from the record and from the configuration slices and fails when they differ. It prints "slice not present" and exits 0 for a slice that does not exist yet, and compares from the moment the slice exists, so no later ticket has to switch it on.

## Out of scope

The splitter (DT-023), the check and its thresholds in code (DT-058), the stage (DT-024), the improvement stage (DT-080). Translation memory across documents, which is rejected in DECISIONS.md, "Memoized requests, no translation memory".

## Open questions

- Whether one maximum fits every language pair. Default: one value taken from the worst pair in the run; a pair whose ratio breaks earlier than the others by a wide margin would get its own value in the slice.
