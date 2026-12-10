---
id: DT-023
title: Split a document into translation units with a hard size limit
status: proposed
priority: P0
size: S
risk: low
epic: EP-02
depends_on: [DT-027, DT-012]
owns: [packages/units/**, packages/config/src/slices/units.ts, docs/decisions/DT-023.md, docs/prompts/DT-023.md]
must_not_touch: [packages/engine/**, packages/memo/**]
---
## Goal

A document of any length becomes an ordered list of units small enough for one engine request each, and every character of translatable text is in exactly one unit, so nothing is translated twice and nothing is left out.

## Context

The brief asks: "How do you translate a document that doesn't fit in one context window, and keep it coherent across the seams?" This ticket owns the first half: the cut. Coherence across the seams is the improvement stage's job (DT-080), which carries terminology across units.

A unit is one block of the internal document (DT-027) or a group of adjacent blocks. The engine segments sentences itself, so a unit boundary inside a sentence damages the translation. The splitter therefore cuts at block boundaries first, at sentence boundaries inside a block that is too long, and at word boundaries only when the block has no punctuation to cut at. Auto-generated captions are the common case of text without punctuation.

Units do not overlap. Overlapping windows are common when text is cut for retrieval, and here they would produce duplicated output.

An engine API that accepts any length is no proof that the model behind it handles any length. The hard maximum per unit comes from the run recorded in ADR 0019, which sends a 5000-character sentence without punctuation and checks that the output covers the input. The value is configuration, defined once in `packages/config/src/slices/units.ts`, with its default per ADR 0019.

## Acceptance

A1. If a unit longer than the hard maximum read from `packages/config/src/slices/units.ts` is requested, then the system shall refuse to construct it, and when a 5000-character input without punctuation is split, the system shall return units that are each within the maximum and that contain every character of the input exactly once and in order. → test: packages/units/src/limit.spec.ts::a 5000-character unpunctuated input is split within the limit with no character lost

A2. The system shall split so that the concatenation of the unit texts equals the document's translatable text for generated documents, with no character in two units, cutting at block boundaries first, then at sentence boundaries, then at word boundaries, and a timed block cut into parts shall keep its interval divided across the parts in order. → test: packages/units/src/split.spec.ts::unit texts concatenate to the translatable text and cuts follow the boundary order

A3. When the same document is split twice with the same settings, the system shall return the same unit ids with the same block membership. → test: packages/units/src/ids.spec.ts::unit ids are stable for the same document and settings

## Test plan

Unit tests only, no engine and no database. A1 and A2 are property-based over generated documents: all block kinds, blocks far over the limit, blocks with no punctuation, scripts without spaces between words, and timed caption blocks.

A2 asserts three named cases in addition to the property: a paragraph with punctuation over the limit is cut only after a sentence end; a block under the limit is never cut; a caption block without punctuation is cut between words and the parts' intervals add up to the original interval.

The package depends on `packages/document-model` only. It reads text through the function that lists translatable blocks, so code blocks never reach a unit.

Mutation for A1: remove the length check from the unit constructor; the limit test goes red.

Mutation for A2: let adjacent units share one sentence of overlap; the concatenation test goes red.

## Out of scope

Sending units to the engine and the ledger (DT-024). The length-ratio guard on the output (DT-058). The run that sets the maximum (DT-012, ADR 0019). Context given to the model across units (DT-080).

## Open questions

- Value of the hard maximum. Default: the value recorded in ADR 0019, on which this ticket depends. A later run of `tools/probes/unit-size/` against a new engine version that shows lost text at that length would lower it.
- Whether small adjacent blocks are grouped into one unit. Default: yes, up to the maximum, within one section, so that the engine sees neighbouring sentences together; table cells are grouped per row.
- How text in scripts without spaces is cut when it has no punctuation. Default: at grapheme cluster boundaries, so that no character is split.
