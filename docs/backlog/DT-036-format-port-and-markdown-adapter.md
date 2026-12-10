---
id: DT-036
title: Add the format port and the Markdown adapter as the second format
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-027, DT-007]
owns: [packages/formats/**, tools/gen/barrels.config.formats.json, packages/shared-types/src/errors/formats.ts, packages/shared-types/src/errors/formats.messages.json, docs/decisions/DT-036.md, docs/prompts/DT-036.md]
must_not_touch: [packages/document-model/**]
---
## Goal

A file format is one directory that implements one port. Markdown is the first adapter built on it and the service's second input format: a Markdown file of any shape goes in, and the same file with the same structure comes back with its text ready to be translated.

## Context

The brief: "At least two input formats. The second one exists to prove the first one's design was extensible", and the question "How would you add a new file format in 10 minutes? Your second format is the evidence."

The second format of this product is Markdown. Markdown may arrive in any shape, every input is converted into the one internal structure (DT-027), and the user gets the file back in the structure they gave.

The port is `FormatAdapter { id, detect, toDocument, fromDocument, exportsTo }`. Adapters live in `packages/formats/src/adapters/<id>/` and are found by a generated barrel (the generator of DT-007 with `tools/gen/barrels.config.formats.json`). Adding a format means adding a directory and running the generator. No file outside that directory is edited by hand.

Markdown is built before PDF because it lets the walking skeleton exist early. The conformance suite written here is exported, and the subtitle adapter (DT-031) and the PDF adapter (DT-039) must pass it. That suite is the evidence for extensibility.

The file is untrusted input. The adapter is a parser, so it has size and time caps and refuses text that is binary or is not valid UTF-8.

## Acceptance

A1. When a new adapter directory is added under `packages/formats/src/adapters/` and the barrel generator is run, the system shall offer that format through the registry with no hand edit outside the directory, and `--check` shall fail while the generated barrel is out of date. → test: packages/formats/src/registry.spec.ts::a fixture adapter directory is picked up by the generator and passes the conformance suite

A2. The system shall export one conformance suite that every adapter runs: detect accepts its own fixtures and declines the others, `toDocument` gives a valid document, and `fromDocument` of an untranslated document gives back the input bytes for the constructs the adapter declares as supported. → test: packages/formats/src/adapters/markdown/conformance.spec.ts::the Markdown adapter passes the conformance suite

A3. When a Markdown file contains headings, paragraphs, ordered and unordered lists, tables, fenced and inline code, links, front matter and HTML blocks, the system shall produce blocks for the translatable text and shall mark fenced code, inline code spans, URLs, front matter and HTML blocks as not translatable. → test: packages/formats/src/adapters/markdown/to-document.spec.ts::code, URLs, front matter and HTML are never offered for translation

A4. When translations are attached and the document is written back, the system shall return a file with the same heading levels, the same table shape, the same list markers and numbering, untouched front matter and untouched code, with only translatable text replaced. → test: packages/formats/src/adapters/markdown/round-trip.spec.ts::the structure the user gave comes back

A5. The system shall keep the leading and trailing whitespace of every block outside the block's text and restore it on write, so that hard line breaks, indented continuation lines and spacing around inline code are byte-identical after an identity round trip. → test: packages/formats/src/adapters/markdown/whitespace.spec.ts::block boundary whitespace survives the round trip

A6. If a file offered as Markdown contains a NUL byte, then the system shall refuse it with `binary_in_text`, and if it is not valid UTF-8, then the system shall refuse it with `invalid_utf8`, in `toDocument` before any block is produced. → test: packages/formats/src/adapters/markdown/hostile.spec.ts::NUL bytes and invalid UTF-8 are refused with their own codes

A7. If a Markdown file has 5000 nested block quotes, 200000 links or a size of 20 MB, then the system shall finish or refuse within the configured time cap without a stack overflow and without the process exiting. → test: packages/formats/src/adapters/markdown/hostile.spec.ts::deep nesting and large files end within the cap

A8. If no adapter detects a file, then the system shall refuse it with `unsupported_type` and a message that lists the accepted types read from the registry. → test: packages/formats/src/registry.spec.ts::an unknown type is refused with the list of accepted types

## Test plan

Unit tests only. Fixtures are real Markdown files: a README with tables and code, a document with front matter, a transcript with one timecoded line per segment, and the hostile set (NUL, escape sequences, invalid UTF-8, deep nesting, 20 MB of repeated words, 200000 links, script tags and `javascript:` links). The last group is parsed here and rendered nowhere: this package never produces HTML.

A1 runs the generator against a temporary copy of the package with one extra fixture adapter, so the test shows that adding a format touches one directory. The time it takes to write that fixture adapter is recorded in the test file's header comment as the measured answer to the 10 minute question.

The error codes `binary_in_text`, `invalid_utf8` and `unsupported_type` are declared once, in this ticket's domain file `packages/shared-types/src/errors/formats.ts`. The intake package (DT-045) and the file checks (DT-054) reuse them from there, and the catalogue test of DT-045 fails on a second declaration of a code.

Mutation for A1: add the Markdown adapter to the barrel by hand and delete the generator call; the registry test goes red on the fixture adapter.

Mutation for A3: treat inline code as translatable text; the to-document test goes red.

Mutation for A5: trim block text and drop the stored whitespace; the whitespace test goes red.

Mutation for A6: decode with replacement characters in place of a fatal decoder; the hostile test goes red on the invalid UTF-8 case.

Mutation for A7: remove the nesting depth cap; the hostile test goes red on the nested quotes case.

## Must not

Render Markdown to HTML in this package. Translate, call the engine or call a model. Let an adapter reach outside its directory for registration. Use a parser configuration that executes or fetches anything named in the file. Import the database client.

## Out of scope

The transcript profile of Markdown with timecodes and chapters (DT-032 adds it under the Markdown adapter). SRT and VTT (DT-031). PDF (DT-039). Preview rendering in the browser (DT-041). The quarantine path that calls `detect` (DT-050).

## Open questions

- Which Markdown dialect is the reference. Default: CommonMark with the table and front matter extensions; constructs outside it are kept byte for byte as blocks of kind other and are not translated.
- Whether link text is translated while the link target is kept. Default: yes, the text is translatable and the target is a protected span.
- Whether image alt text is translated. Default: yes, same rule as link text.
