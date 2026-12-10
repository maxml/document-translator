---
id: DT-010
title: Investigate a free or trial LLM provider usable behind the OpenAI interface
status: dropped
priority: P3
size: S
risk: low
epic: EP-01
depends_on: []
owns: []
must_not_touch: []
---
## Goal

Retired. This ticket asked which free or trial model provider the service could be developed against so that translating whole documents with a model would not burn paid quota.

## Context

Two decisions removed the question.

The translator is a deterministic machine translation engine that runs in its own container, and the model only improves the text and powers the chat (DECISIONS.md, "Machine translation does the translating, the LLM improves it"). Whole documents are no longer sent through a model, so the volume that made a free provider necessary is gone.

The brief requires the real OpenAI API behind an interface, and the model gateway (DT-022) is developed against a fake, so development needs no second provider either.

What is left of the original scope belongs to other tickets: the translation engine comparison and its record are DT-015, the provider interface, the fake and the cost accounting are DT-022, and the price arithmetic for one document comes from the ledger through DT-064.

The id is kept and is not reused.

## Acceptance

A1. The system shall keep this file with status `dropped` and the reason above, and no other ticket shall list DT-010 in `depends_on`. → command: `grep -l "^depends_on:.*DT-010" docs/backlog/DT-*.md` prints nothing
