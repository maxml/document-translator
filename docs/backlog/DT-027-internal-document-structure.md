---
id: DT-027
title: Define the one internal document structure every format converts into
status: proposed
priority: P0
size: M
risk: low
epic: EP-02
depends_on: [DT-001, DT-020]
owns: [packages/document-model/**, docs/decisions/DT-027.md, docs/prompts/DT-027.md]
must_not_touch: [packages/formats/**]
---
## Goal

There is one in-memory and stored shape for a document, whatever file it came from. Translation, the numbers-and-identifiers check, the glossary and the improvement stage all work on that shape and know nothing about PDF, Markdown or subtitles.

## Context

The brief asks for at least two input formats where "the second one exists to prove the first one's design was extensible", and asks how a new format is added in 10 minutes. That works only if everything after parsing is format-blind.

This project requires one internal structure. Any input is converted into it, and the user gets the file back in the structure they gave. Code for the structure may be carried over from the author's earlier work, and what is carried over is recorded in this ticket's prompts fragment.

The shape: `Document { meta, blocks }` and `Block { id, kind, text, timing?, locator }`. Block kinds: heading, paragraph, list item, table cell, code, caption segment, other. `timing` is `{ startMs, endMs }` and exists for transcript and subtitle blocks. `locator` is opaque to everything except the format adapter that produced it: it is how the adapter finds the place to write a translation back, and it is what lets the output keep the user's structure.

The source text of a block is never changed. A translation is attached to a block per target language.

## Acceptance

A1. If a document is constructed with duplicate block ids, with a block of an unknown kind, or with a block that has no locator, then the system shall refuse to construct it, and the constructor shall be the only way to obtain a `Document`. → test: packages/document-model/src/document.spec.ts::an invalid document cannot be constructed

A2. When the same input bytes are converted twice with the same adapter settings, the system shall assign the same block ids in the same order. → test: packages/document-model/src/block-id.spec.ts::block ids are stable for the same input

A3. The system shall mark blocks of kind code as not translatable in the constructor, and the function that lists translatable blocks shall be the only source of text for translation and shall leave those blocks out. → test: packages/document-model/src/translatable.spec.ts::code blocks are not offered for translation

A4. If a block's timing has an end before its start, or a timed block starts before the start of the timed block that precedes it, then the system shall refuse to construct the document. → test: packages/document-model/src/timing.spec.ts::timing that runs backwards is refused

A5. When a translation is attached to a block for a target language, the system shall keep the source text unchanged and keep translations for other target languages, and attaching to a block that is not translatable shall be refused. → test: packages/document-model/src/translation.spec.ts::attaching a translation leaves the source and other languages untouched

A6. The system shall serialise a document so that reading it back gives a deep-equal document, for generated documents of every block kind, with and without timing and translations. → test: packages/document-model/src/serialise.spec.ts::fromJSON of toJSON is deep-equal for generated documents

A7. When a document is stored through the persistence mapping and loaded in a new process, the system shall return the same block ids in the same order with the same kinds, timing and attached translations. → test: packages/document-model/src/persist.int.spec.ts::a stored document reloads with the same blocks in the same order

## Test plan

Unit tests on Vitest only, except A7. A2 and A6 are property-based: documents are generated across all block kinds, with and without timing.

A7 is the reader test for the stored document as a durable record. It maps to the `documents` and `blocks` tables of DT-020, which this ticket depends on, and runs against a real PostgreSQL.

The package has no dependency on any format library, on the database client or on NestJS. A dependency check in the package's lint configuration asserts this.

Mutation for A1: remove the duplicate id check; the construction test goes red.

Mutation for A3: let the translatable list include code blocks; the translatable test goes red.

Mutation for A4: remove the ordering check; the timing test goes red.

Mutation for A5: write the translation into `text`; the attach test goes red.

## Out of scope

Any format parsing or writing (DT-036, DT-031, DT-039). Splitting into translation units (DT-023). The numbers-and-identifiers check (DT-058). Blocks of a PDF job, which are built from the strings its engine sends for translation and keyed by text hash, page and occurrence (DT-038).

## Open questions

- How block ids are derived. Default: a hash of the block's position path and its source text, so that the same bytes give the same ids and an edited block gets a new id.
- Whether inline code inside a paragraph is its own block. Default: it stays inside the paragraph's text as a protected span that the adapter marks, and the invariant check (DT-058) verifies it survived.
