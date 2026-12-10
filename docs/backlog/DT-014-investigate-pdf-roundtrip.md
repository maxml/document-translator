---
id: DT-014
title: Investigate PDF extraction and regeneration that keeps the layout
status: proposed
priority: P0
size: M
risk: low
epic: EP-01
depends_on: []
owns: [docs/research/pdf-roundtrip.md, docs/adr/**]
must_not_touch: []
---
## Goal

Choose how a PDF is read into translatable units and written back as a PDF, and know in advance which documents will come out badly.

## Context

The minimum product in the assessment is PDF in, translated PDF out, and the first thing a reviewer does is upload a PDF. PDF has no paragraphs or reading order in the file format, translated text changes length, and the target language may need a font the source file does not embed. This is the highest technical risk in the project and has to be probed before the pipeline is designed around it.

The format layer must also make a second format cheap to add. The second format is planned to be subtitle files, which are far simpler, so the interface should be shaped by the PDF case and proven by the subtitle case.

## Acceptance

A1. The report compares at least three approaches by running them: replace text in place inside the original PDF, extract to an intermediate structure and render a new PDF, and convert through another document format and back. For each: libraries, their licences (noting any that are copyleft or commercial), and whether they run in a Node container or need a second runtime.

A2. Each approach is run on the same six files: plain text report, two-column paper, document with tables, document with images and captions, a form, and a file in a right-to-left or non-Latin target language. Input and output pages are saved side by side as evidence.

A3. The report states for each approach what happens when the translation is 30% longer than the source, and how fonts for Cyrillic and other scripts are supplied.

A4. Scanned PDFs: the report states how a file with no text layer is detected, and compares rejecting it with a clear message against running text recognition, with the cost of each.

A5. The format adapter interface is proposed: what an adapter extracts, what it receives back, and what it must guarantee. The same interface is checked on paper against a subtitle file.

A6. An ADR records the approach, the rejected ones, and the known bad cases that will be listed in the README.

## Out of scope

Editing the translation before download. Word, Excel and PowerPoint.
