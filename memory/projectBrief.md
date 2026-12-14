# Project brief

Document Translator takes a document in one language and returns the same document in another language, in the same format: a PDF comes back as a PDF, a Markdown file as Markdown, a subtitle file as subtitles with its timings. It is built as a service that a team would be willing to operate, and it exists as a project for a software engineer assessment, not affiliated with the company that set it.

## Why the product exists

Translating a document well is not one call to a language model. The model is slow, expensive and occasionally wrong, so the product wraps it in a pipeline where a local machine translation engine does the bulk of the work, code checks every answer, and the model only improves the blocks that fail a check.

## Who it is for

People who publish the same YouTube channel in several languages. Their document is the transcript, and they need the text back with the timestamps kept. PDF is supported because the brief requires it and because the same people translate scripts and briefs.

## Goals

- A service a team would be willing to operate, not a demonstration.
- The language model is one dependency among several: slow, expensive and occasionally wrong, so it is used only where code has flagged a block.
- A real document takes minutes, so the work runs on the server and the page can be closed.
- Killing and restarting containers in the middle of a translation loses nothing and corrupts nothing.
- The cost of a document and its latency are measured and known.

## Invariants

- The output has the same format and structure as the input, and timestamps survive.
- Every upload is limited in size and time, quarantined and inspected in a sandbox with no network before anything reads it.
- A translation always runs with a glossary, and the order is correction, improvement, correction.
- The user is told what was improved, and what was kept as source text and why.
- Every engine call and model call has one reserved and one settled event in an append-only ledger.
- A job is never lost to a restart: a queue item and the row that describes it commit together.
- The web application and an editor or agent reach the same core, so both get the same limits, checks, job and errors.

## Where the detail is

- The architecture onboarding is in [architecture/README.md](architecture/README.md), and the technology list is in [techStack.md](techStack.md).
- The decision records are indexed in [the ADR index](../docs/adr/README.md), and the meaning of each boundary is in [CONTRACTS.md](../CONTRACTS.md).
- The repository entry point is [the README](../README.md).
