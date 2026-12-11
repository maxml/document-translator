---
id: DT-058
title: Accept a translation only when its numbers and identifiers survive
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-027, DT-012]
owns: [packages/accepted-translation/**, packages/config/src/slices/translate.ts, docs/decisions/DT-058.md, docs/prompts/DT-058.md]
must_not_touch: [packages/engine/**, packages/memo/**]
---
## Goal

A translated text can be attached to a block only as a value that has passed one deterministic check: its numbers, units, links, code, identifiers and placeholders are the ones the source has. Engine output, an agent's edit and a chat edit all pass through the same door.

## Context

The brief calls the model "occasionally wrong" and asks that nothing is "silently lost or corrupted". Machine translation engines were seen in the runs behind ADR 0016 to drop digits and to invent units, and a language model can do the same. A specification, a price or a part number that changes in translation is the worst defect this product can ship, and it is one a program can detect.

The check lives in its own package so that the translation stage (DT-024), the improvement stage (DT-080), the chat (DT-081), the PDF bridge (DT-038) and the glossary correction (DT-096) depend on it and none of them can reach around it. The type `AcceptedTranslation` has one constructor. The document model (DT-027) attaches a translation to a block; this package is the only producer of the value it accepts from a pipeline stage.

A second, cheaper guard catches a different failure: an engine that returns a short or empty answer for a long input. The length-ratio thresholds come from the run recorded in ADR 0019 and are defined once, in this ticket's config slice.

## Acceptance

A1. The system shall make the constructor of `AcceptedTranslation` the only way to obtain that value, and the constructor shall refuse a text whose numbers, units, URLs, code spans, identifiers or placeholders differ from the source block as a multiset. → test: packages/accepted-translation/src/accepted-translation.spec.ts::a translation with a lost digit or a changed unit cannot be constructed

A2. If the constructor refuses a text, then the system shall return a failure value that lists, per token class, what is missing and what was added, and a repair offered for that block shall be accepted only through the same constructor. → test: packages/accepted-translation/src/failure.spec.ts::the failure names the lost and the added tokens and a repair is checked again

A3. If an output for an input over the configured size is shorter than the configured ratio of that input, or is empty, then the system shall report it as bad output through one function, and inputs under the size shall never be judged by ratio. → test: packages/accepted-translation/src/length-ratio.spec.ts::a truncated output for a long input is reported and a short input is left alone

A4. The system shall define the length-ratio thresholds and the low-confidence share once, in `packages/config/src/slices/translate.ts`, and if a value is missing or outside its range then the system shall refuse to start and name the variable. → test: packages/accepted-translation/src/config.spec.ts::a threshold outside its range stops the start with the variable named

A5. The system shall extract protected tokens the same way for Latin and Cyrillic text and compare numbers by value, reading the source number by the convention of the source language and the target number by the convention of the target language, from one table that states the decimal and thousands separators per language and is applied per language pair, so that for English to Ukrainian `1,500` equals `1 500` and `1.5` equals `1,5`, while `1.5` against `1 500` is refused, and a number that was dropped, changed or cut out of an identifier is refused; a pair with a language the table does not hold shall compare numbers as raw strings. → test: packages/accepted-translation/src/tokens.spec.ts::for English to Ukrainian 1,500 equals 1 500 and 1.5 equals 1,5, 1.5 against 1 500 is refused, and a lost 2013 in newstest2013 and a dropped clause with 10-minute are refused

## Test plan

Unit tests only: no engine, no database, no model. A1 is covered by a table of cases (lost digit, added unit, changed URL, translated code span, renamed identifier, dropped placeholder, and a reordered but equal multiset, which passes) and by a property-based test: any text built from the source by changing one protected token is refused.

A2 feeds the failure value to a scripted repair twice: a repair that restores the token is accepted, and a repair that breaks another token is refused with a new failure.

The package depends on `packages/document-model` and the config package only. A dependency check in its lint configuration asserts that it imports no engine, memo, queue or provider package.

Mutation for A1: make the constructor skip the comparison of numbers; the lost digit test goes red.

Mutation for A2: accept a repair without calling the constructor; the second repair case goes red.

Mutation for A3: remove the ratio comparison; the truncated output test goes red.

A5 takes its cases from the run in `tools/probes/pdf-engine/`: of 59 requests with numbers in the nine-page run, 7 mismatched as raw strings, 4 of them a decimal comma (`3.5` to `3,5`, `4.5` to `4,5`, `0.3` to `0,3`), one a thousands separator (`100,000` to `100 000`), and two real losses (the clause with `10-minute` dropped, `newstest2013` losing `2013`). The first five must pass under the English to Ukrainian conventions and the last two must be refused. Three cases are added to pin the convention per side: an English `1,500` against a Ukrainian `1 500` is equal, an English `1.5` against a Ukrainian `1 500` is refused, and an English `1,500` against a Ukrainian `1,5` is refused. The header `NIST AI 100-1` answered as `NIST AI 100- 1` with a spurious word keeps all its digits and passes; the test states this as a known limit.

The convention table of A5 holds the languages the engine image ships (DT-028): English with a period as the decimal sign and a comma for thousands; Ukrainian with a decimal comma and a space for thousands; German with a decimal comma and a period for thousands. No character is read both ways on one side: in an English source a comma is a thousands separator and nothing else, and in a Ukrainian target it is a decimal sign and nothing else. The test table has one group per shipped pair and direction, and the same three cases in each, written in that pair's conventions.

Mutation for A5: compare numbers as raw strings; the separator cases go red. Second mutation: ignore digits inside identifiers; the `newstest2013` case goes red. Third mutation: read a comma as either separator on both sides; the case `1.5` against `1 500` stays refused, and the added case of an English `1,500` against a Ukrainian `1,5` goes red, because it is accepted.

## Must not

Export a second way to build `AcceptedTranslation`. Use a model to decide whether a translation is acceptable. Relax the check for one format or one stage. Treat a failed check as a warning.

## Out of scope

What a stage does with a failed block (DT-024). Repairing a block (DT-080). Checks on model output against prompt injection (DT-051). The values of the thresholds (ADR 0019, DT-012).

## Open questions

- Number formats. Default: each side is read by its own language's convention, so an English `1,000.5` and a Ukrainian `1 000,5` are equal; a format the reader cannot parse under that convention is compared as a raw string. A corpus case where this hides a real change would make the comparison strict again.
- A number the engine copied unchanged into the target. Default: accepted when the target token is identical to the source token, character for character, because a number that was carried over was neither lost nor changed, and engines often leave `3.5` as it is in a Ukrainian sentence. The value comparison under the target convention applies only to a token that differs. A decision to require localised separators would turn such blocks into flagged ones, and the README would say that numbers may keep source formatting.
- Units written out in words in the target language (for example "km" and its spelled form). Default: a unit symbol must survive as a symbol; spelled forms are not recognised. Evidence from the quality run of DT-060 that this rejects many good translations would add a per-language table.
- Value of the length-ratio thresholds. Default: per ADR 0019; until that record is accepted the slice carries the working values 200 characters and 0.3, marked as unverified.
