---
id: DT-015
title: Record the translation engine and request memoization decisions with their runs
status: proposed
priority: P1
size: M
risk: low
epic: EP-01
depends_on: [DT-002]
owns: [docs/adr/0016-*, docs/adr/0017-*, tools/probes/translation-engines/**, tools/probes/memo-duplicates/**, docs/research/translation-engines/**, docs/decisions/DT-015.md, docs/prompts/DT-015.md]
must_not_touch: [apps/**, packages/**, services/**]
---
## Goal

A reviewer who asks "why is the translator not the LLM, and why this engine" finds a record with the alternatives, the runs behind the choice, and the places where the chosen engine is weak.

## Context

DECISIONS.md, "Machine translation does the translating, the LLM improves it": the translator is deterministic. A ready machine translation service does the translating, and a model is used only where deterministic approaches fail: improving the text and chat. DECISIONS.md, "Memoized requests, no translation memory": there is no translation memory, because maintaining it costs more than sending the request again; requests to the engine are memoized instead. The AGPL-3.0 licence of LibreTranslate is accepted for a separate container with unmodified code. DECISIONS.md, "Our own translation engine, because YouTube's auto-translated captions cannot be relied on": the video platform's own auto-translated captions were refused with HTTP 429 three times out of three in our run, which is an argument for running our own engine and is stated where a reader sees it. A hosted fallback engine is a separate ticket (DT-025).

The engine container (DT-028) pins what this record names, so it depends on this ticket.

The brief's minimum product says the content is translated "using an LLM". The record states this wording, states what the service does instead, and gives the reason, so the difference is a declared trade-off.

Record 0016 compares self-hosted engines (LibreTranslate, a browser-engine based translator, the OPUS models run directly, a large multilingual model with a non-commercial licence) and hosted services (the large cloud translation APIs and the free anonymous ones) on: account needed, licence, determinism in the runs made, what happens to markup, limits, and behaviour after a quota is used up. Record 0017 covers the memo: the key, where it lives, what is never stored, and why near-match lookup was rejected.

The engine comparison rests on a small sample of passages. The record says so, and says that the choice of LibreTranslate is an engineering argument (a ready server, a health endpoint, maintenance) and makes no claim about translation quality between the self-hosted engines.

## Acceptance

A1. The system shall contain accepted records 0016 and 0017 that pass the checker from DT-002, and 0016 shall quote the brief's wording about translating with an LLM next to what the service does and why. → command: `node tools/adr/check.mjs --require 0016 brief-wording,what-we-do,reason` exits 0

A2. When `tools/probes/translation-engines/run.sh` is run, the system shall translate the committed passages with each self-hosted engine twice and print, per engine, whether the two outputs were identical, the latency, and the list of numbers and product names that changed between source and output. → command: `tools/probes/translation-engines/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0016` reports no difference in the non-timing columns

A3. The system shall word the determinism claim in record 0016 with its scope: the same image digest, the same model files and the same input gave the same output in the runs made; and record 0017 shall state that memoization stores what the engine returned and does not rely on determinism for correctness. → command: `node tools/adr/check.mjs --require 0016 determinism-scope` and `--require 0017 no-determinism-dependency` exit 0

A4. The system shall state in record 0016 the weaknesses seen in the runs (numbers and units altered, product names translated, table cells translated without context, Markdown tables broken in plain-text mode) and name the ticket that handles each. → command: `node tools/adr/check.mjs --require 0016 weaknesses-with-owners` exits 0

A5. The system shall describe the hosted engine in record 0016 as a candidate that was not run, shall state that document translation APIs do support glossaries and were not chosen because the brief requires our own pipeline with a retry per unit and a ledger, and shall quote the two independent limits of the cloud free tier as two limits. → command: `node tools/adr/check.mjs --require 0016 hosted-candidate-not-run,document-apis,limits-wording` exits 0

A6. When `tools/probes/memo-duplicates/run.sh` is run, the system shall count duplicate blocks in the committed sample documents, and record 0017 shall call that number a duplicate-block count and shall name the kill-and-restart run (DT-047) as the place where the benefit of memoization is measured. → command: `tools/probes/memo-duplicates/run.sh` exits 0, and `node tools/adr/check.mjs --require 0017 duplicate-count-wording,benefit-measured-in` exits 0

## Test plan

The research report behind this ticket, with its sources, is kept under `docs/research/translation-engines/` and is listed with the rerun commands of its probes by the research index (DT-002 A4). Before the files this ticket brings in are committed, the entry gate of DT-002 is run on them (`node tools/adr/entry-gate.mjs <paths>`, DT-002 A4), and its output is committed in `docs/decisions/DT-015.md`. The passages and the translated output of the runs sit under `tools/probes/translation-engines/samples/` and `tools/probes/memo-duplicates/samples/`, which this ticket lists in `docs/sample-paths/DT-015.json`; the records quote counts and no translated text.

The probe starts each engine in a container, records the container id and stops it by that id. Passages are committed with the script; the hosted services are not called.

Mutation for A2: change one number in the committed output of a run; the comparison with the record's table reports the difference and exits non-zero.

Each record has its own probe folder, as the checker of DT-002 requires: `translation-engines` for 0016 and `memo-duplicates` for 0017.

The sentence that links the refused requests for auto-translated captions to running our own engine is checked in the README by DT-070 and in DECISIONS.md by DT-071. Here the record links the saved output of the three refused requests.

## Out of scope

Running the engine in the stack (DT-028). The memo implementation (DT-029). The hosted fallback (DT-025).

## Open questions

- A second look at the browser-engine based translator, which was faster and kept a table better on the small sample. Default: stay with LibreTranslate for the ready server and health endpoint, and list the other engine under "what would make us revisit"; a larger sample on which it keeps tables and numbers better would reopen the choice.
