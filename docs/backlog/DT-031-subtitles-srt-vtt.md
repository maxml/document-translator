---
id: DT-031
title: Read and write SRT and VTT subtitles with timings kept
status: proposed
priority: P1
size: M
risk: high
epic: EP-03
depends_on: [DT-036, DT-040]
owns: [packages/formats/src/adapters/subtitles/**, packages/shared-types/src/errors/subtitles.ts, packages/shared-types/src/errors/subtitles.messages.json, packages/intake/src/renditions/srt.ts, packages/intake/src/renditions/vtt.ts, docs/decisions/DT-031.md, docs/prompts/DT-031.md]
must_not_touch: [packages/formats/src/adapters/markdown/**]
---
## Goal

A translated transcript can be downloaded as SRT or VTT with every cue on its original timing, so the text goes straight back onto the video, and a subtitle file can be uploaded as the source.

## Context

DECISIONS.md, "Who this is for": the service is for people who run one YouTube channel in several languages. Their document is a transcript, and a translated transcript is useful to them when it loads as a subtitle track.

The second format is Markdown, and SRT and VTT are part of the product. Here they are the export of any document whose blocks carry timing, and an accepted upload. Every input becomes the one internal structure, and timing is a field of a block there (DT-027).

The adapter follows the port of DT-036 and is discovered by the generated barrel. Export goes through `getOutput` in the intake package: this ticket adds two rendition files, `packages/intake/src/renditions/srt.ts` and `vtt.ts`, to the renditions barrel that DT-045 created, and each calls the adapter. The REST route already passes `as` through (DT-040), so no file of the API or of the intake package's own code is edited, and the MCP door gets the same renditions from the same place.

A translation is often longer than its source line. The cue's interval is fixed by the video, so the text is laid out inside it.

## Acceptance

A1. The system shall register the subtitles adapter through the generated barrel, and it shall pass the DT-036 conformance suite for SRT and for VTT. → test: packages/formats/src/adapters/subtitles/conformance.spec.ts::SRT and VTT pass the conformance suite

A2. When an SRT or VTT file is converted to a document and written back, the system shall produce start and end times identical to the input for every cue. → test: packages/formats/src/adapters/subtitles/roundtrip.spec.ts::every cue keeps its start and end time

A3. Where a document's blocks carry timing, the system shall serve it as SRT or VTT from `GET /jobs/:id/output?as=srt` and `?as=vtt` through the renditions registered with `getOutput`, with no change to a file under `apps/api`, and shall answer a request for a document without timing with the code `no_timing`. → test: packages/formats/src/adapters/subtitles/export.int.spec.ts::a timed document exports as SRT and VTT and an untimed one is refused with a code

A4. When a translated line is longer than the line limit, the system shall split it into cues that lie inside the original interval with at most 42 characters per line. → test: packages/formats/src/adapters/subtitles/layout.spec.ts::a long line is split inside its interval at 42 characters

A5. If the number of translated lines differs from the number of source cues, then the system shall fail the write with the code `line_count_mismatch` and produce no file. → test: packages/formats/src/adapters/subtitles/mismatch.spec.ts::a missing line fails the write and shifts nothing

A6. If an uploaded subtitle file has overlapping cues, negative or reversed times, binary content, or more cues than the configured cap, then the system shall refuse it with a specific code or handle it inside the time and memory caps, and a file of one million cues shall end within the time cap. → test: packages/formats/src/adapters/subtitles/hostile.spec.ts::hostile subtitle files are refused or bounded

A7. The system shall convert the hand-annotated fixture, which holds a legitimately repeated phrase and rolling captions, with no word duplicated and no word deleted against the annotation. → test: packages/formats/src/adapters/subtitles/dedup.spec.ts::the annotated fixture has no duplication and no deletion

## Test plan

Unit tests on fixtures: authored subtitles, auto-generated rolling captions in VTT, and a hand-annotated file whose expected word stream was written by a person. The export test runs through the REST route with the engine fake.

The exported file is a durable artefact with a reader in this ticket: A2 parses what the adapter wrote and compares timings.

Mutation for A2: round times to whole seconds on write; the round trip test goes red.

Mutation for A3: delete the `vtt` rendition file and regenerate the barrel; the export test goes red with `unsupported_rendition` for that value.

Mutation for A5: pad a missing line with an empty cue; the mismatch test goes red.

Mutation for A6: remove the cue cap; the hostile test exceeds the time cap.

Mutation for A7: take the first line of each rolling cue; the annotated fixture test reports deleted words.

## Must not

Move a cue outside its original interval. Write a file when the line count differs. Read the user's file name into any path. Edit a route or a controller to add a rendition.

## Out of scope

Fetching captions from a link (DT-032). Quarantine and scanning of the uploaded file (DT-050, DT-052). Restoring punctuation in auto captions.

## Open questions

- Subtitle files as an upload, in addition to being an export. Default: accepted as input, since the adapter parses both formats for the round trip and a creator's fallback when a link fails is the subtitle file they already have.
- Cue cap per file. Default: 20000 cues, configurable.
- Line limit. Default: 42 characters and two lines per cue.
