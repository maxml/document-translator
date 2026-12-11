---
id: DT-039
title: Translate a PDF end to end with the improvement stage in the path
status: proposed
priority: P0
size: M
risk: high
epic: EP-03
depends_on: [DT-036, DT-038, DT-045, DT-080]
owns: [packages/formats/src/adapters/pdf/**, apps/worker/src/pdf/**, tools/e2e/pdf/**, docs/decisions/DT-039.md, docs/prompts/DT-039.md]
must_not_touch: [packages/pdf/src/runner/**, packages/pdf/src/bridge/**]
---
## Goal

A user uploads a PDF and gets a translated PDF back with the same pages, and the text in that PDF has been through the same check, glossary and model improvement as a Markdown document.

## Context

This is the brief's minimum product: accept a PDF, translate it "using an LLM", output a translated PDF.

DECISIONS.md, "An existing project handles PDF, attached as a submodule": an existing open-source engine does extraction and layout (ADR 0023). DECISIONS.md, "Machine translation does the translating, the LLM improves it": the model improves the machine translation, so the improvement stage has to run on the PDF path too, or a reviewer who uploads a PDF sees no model involvement at all.

The project has one internal document structure. For PDF the engine keeps extraction and layout to itself, so the internal document of a PDF job is built from the strings the engine sends through the bridge, one block per distinct string (DT-038 stores them, with an id derived from the job and the hash of the source text). Checks, glossary, improvement and memo work on those blocks as they do for Markdown. This deviation from "every input is converted into the structure and written back from it" is stated in DECISIONS.md under its own heading by DT-071.

A PDF goes through the engine once. The runs in `tools/probes/pdf-engine/` (ADR 0023) showed that page ranges give nearly the same output at about twice the time and that a killed run leaves nothing to resume, so there are no ranges and no second pass. The engine asks for each translation synchronously, so everything that changes a string happens inside its bridge call: the engine stage, the acceptance check, then the registered post-engine steps, which are the improvement agent of DT-080 for a flagged block and the glossary correction of DT-096 once it lands. The text the bridge answers with is the text stored for the block, and that is the text in the output PDF.

On the queue a PDF job is one `pdf-run` item followed by the same `finalize` item as every other job. This ticket registers the kind `pdf-run` by adding its handler directory `apps/worker/src/pdf/` with a `handler.ts` that exports the kind, the handler and its deadline; it does not edit the queue package. The handler makes two kinds of call inside one item, engine calls and model calls. The policy for an earlier attempt with an unknown outcome belongs to the stage of each call (`engine`: resend; `improve`: the outcome-unknown rule), declared where the call is made, so the handler declares none of its own. Runs go through the runner of DT-059, and every write the handler and its bridge make goes through `fencedWrite` of DT-021.

The handler is what ties a running engine child to the attempt that started it. The run row with its token is committed before the spawn request (DT-059 A1). Before that request is sent, the handler registers the token with its `HeldAttempt` in the bridge registry of DT-038, and it removes the entry when the run ends, whatever the outcome. The bridge serves a call only for a registered token whose run is the active attempt of the item, so an engine child that outlived its worker cannot write under a later attempt.

The improvement of a string on this path has a wall-clock budget (DT-038 A6), 140 seconds with the shipped values, because the engine waits at most 300 seconds for a translator command. That is one model call with its retry, so a flagged PDF block gets one improvement attempt, and a block whose attempt does not finish in time keeps its checked machine translation with the flag `not_improved`.

## Acceptance

A1. The system shall register the PDF adapter only through the generated barrel, and the adapter shall pass these named cases: detect accepts the PDF fixtures and declines the Markdown and subtitle fixtures; the registry lists the type; `toDocument` gives a valid document from bridged blocks; and, in place of the write-back cases of the DT-036 suite, the output has the same page count as the input and its extracted text is in the target language. → test: packages/formats/src/adapters/pdf/conformance.spec.ts::the PDF adapter passes the four named cases

A2. When a text PDF is uploaded through the REST API, the system shall return a PDF with the same page count whose extracted text is in the target language for the fixture. → command: `tools/e2e/pdf/run.sh` exits 0 and prints `pages: equal` and `language: target`

A3. The system shall keep the table fixture as a table and the two-column fixture in its reading order, checked by page count and by the order of extracted text against a recorded expectation. → test: apps/worker/src/pdf/layout.int.spec.ts::table and two-column fixtures keep page count and text order

A4. When a PDF job runs, the system shall start exactly one engine run for it, with no page range, and every string the engine asks for shall be answered with the accepted text stored for its block after the post-engine steps ran inside that bridge call, so that the text extracted from the output PDF contains the stored text of every block. → test: apps/worker/src/pdf/one-pass.int.spec.ts::one run is started and the output PDF text equals the stored block texts

A5. When a PDF whose fixture carries a block that the improvement detectors flag is translated with the model provider configured, the system shall make at least one agent call for it inside its bridge call, write one `reserved` and one `settled` ledger event in the stage `improve` per model call, put the improved text into the output PDF, and show in the status resource the count `improved_blocks` and, for each flagged block, its flag and its occurrence count. → test: apps/worker/src/pdf/improve.int.spec.ts::a planted flagged block on the PDF path causes an agent call with one ledger pair, improved text in the output and a count in the status

A6. When the engine run is verified, the system shall enqueue `finalize` in the transaction that completes the `pdf-run` item, and a `finalize` item delivered twice shall produce one output and one terminal event. → test: apps/worker/src/pdf/finalize.int.spec.ts::a repeated finalize gives one output and one terminal event

A7. If the runner or the bridge reports a failure, then the system shall mark the job `failed` with that code, keep no output file for it, and show the code in the status resource. → test: apps/worker/src/pdf/failure.int.spec.ts::a failed run leaves a failed job with a code and no output

A8. When the `pdf-run` handler starts a run, the system shall register the run token with the handler's `HeldAttempt` in the bridge registry before the spawn request is sent and remove the entry when the run ends by success, failure, deadline or a lost item, and if the item is delivered again while a child of the earlier attempt is still alive, then a bridge call from that child shall be refused and shall write nothing, while the calls of the new run are served. → test: apps/worker/src/pdf/registry.int.spec.ts::an orphan run calling the bridge after a newer attempt started is refused and the registry holds no entry after each way a run can end

## Test plan

Integration tests use the stand-in engine binary of DT-059, the engine fake and the fake model provider, so they run in CI. The stand-in ends a translator command at the translator timeout of the deadlines module, as the real engine does, so a bridge call that takes too long fails here too. `tools/e2e/pdf/run.sh` runs against the real pinned PDF engine and the real translation engine, nightly and before submission. Fixtures: a three-page report, a two-column article excerpt, a table page, and a page with a planted name that the improvement detectors flag.

A4 is the reader test for stored block texts: the output file holds what the pipeline stored. A5 uses the fake provider scripted to propose one edit; the ledger is read through the reader of DT-018. The handler directory is picked up by the worker barrel, and a test asserts that the kind `pdf-run` is registered once and that no file under `packages/queue` names it.

Mutation for A4: answer the engine with the machine translation before the post-engine steps ran; the one-pass test goes red on the text of the improved block. Second guard: start a run per page range; the test goes red on the run count.

Mutation for A5: skip the post-engine steps for PDF jobs; the improve test goes red with zero agent calls.

A8 keeps the stand-in child of the first attempt alive, kills only the worker process by the pid and start time recorded at spawn, starts a new worker and waits for the item to be delivered again. The old child then sends a request with its token: the bridge refuses it and the block, ledger and memo rows are unchanged. The new run's requests are answered. The test then ends runs in each of the four ways and reads the registry after each.

Mutation for A8: register the token under the job id so that any run of the job resolves; the orphan case goes red with a block written through the old child's call. Second mutation: skip the removal on a failed run; the registry assertion goes red.

Mutation for A6: enqueue `finalize` outside the completing transaction; the finalize test goes red after a kill between the two with a job that never ends.

Mutation for A7: write the output file before verification passes; the failure test finds an output for a failed job.

## Must not

Mark a job `succeeded` with a partial PDF. Call the PDF engine outside the DT-059 runner. Parse or rewrite PDF content in this repository's own code. Register the adapter by editing a shared file. Skip any registered post-engine step for PDF. Run the engine a second time over a document or over a page range. Edit `packages/queue/**` to add the item kind.

## Out of scope

Recovery after a kill, progress events and large documents (DT-065). Rejecting corrupt, scanned, encrypted or oversized PDFs before the job starts (DT-054). Latency and memory numbers (DT-061). The web screens (DT-041).

## Open questions

- What a model call inside a bridge call does to the run time. Default: accepted, because only flagged blocks reach the agent, each is bounded by the improvement budget, and a repeated string is improved once (DT-038 A1); DT-061 measures the 200-page run with the fake provider and one run with the real one. A measured run over the job deadline would lower the number of blocks improved per document, and the status resource would show the rest as flagged.
- Whether a block improved in an earlier attempt is improved again after a restart. Default: no; the bridge answers from the stored block (DT-038 A1) and the agent's stored turns are replayed (DT-080 A7).
