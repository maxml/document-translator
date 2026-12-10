---
id: DT-012
title: Investigate chunking and document context for coherent translation
status: proposed
priority: P0
size: M
risk: low
epic: EP-01
depends_on: [DT-010]
owns: [docs/research/chunking.md, docs/adr/**]
must_not_touch: []
---
## Goal

Decide how a document that does not fit one request is split, and what context travels with each piece so the translation stays consistent across the seams.

## Context

Chunking advice written for retrieval only partly applies. Boundaries that follow structure and sentences carry over, and so does attaching document context to each chunk. Overlap does not: in translation, overlapping text would be translated twice, so a neighbouring chunk can only be shown as read-only context. Retrieval-sized chunks are also too small. Here chunk size trades coherence against the cost of retrying a failed chunk and the output token limit.

A document that fits the context window can be placed whole in the cached prefix of the prompt, with one chunk requested at a time.

The owner also asked whether a hosted service exists that takes a link and returns the split or translated text, so the service would not own this problem.

## Acceptance

A1. The report lists hosted services that accept a document or a link and handle splitting themselves, with limits, price and what control they leave over terminology. It states plainly whether any of them fits the assessment, which requires the translation to be done by an LLM behind the service's own interface.

A2. Three strategies are compared by measurement on the same three documents (a structured PDF, a long transcript without punctuation, a document with tables): split by size, split by structure with a sentence-safe fallback, and whole document in a cached prefix. Measured for each: share of sentences cut, terminology consistency across seams for ten tracked terms, tokens in and out, and wall time.

A3. The per-chunk context is specified: document summary, heading path, glossary subset, previous chunk with its accepted translation. The report shows which part sits in the cached prefix and which part changes per request.

A4. The chunk size is given in tokens with the reasoning, and the report states how a chunk boundary is chosen for a transcript that has no punctuation.

A5. An ADR records the strategy and the rejected ones with the measured numbers.

## Out of scope

Translation memory across documents.
