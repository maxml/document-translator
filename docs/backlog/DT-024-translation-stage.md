---
id: DT-024
title: Translate a document unit by unit with a numbers-and-identifiers check
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-017, DT-023, DT-029, DT-045, DT-057, DT-058]
owns: [packages/translate/**, apps/worker/src/translate/**, packages/shared-types/src/errors/translation.ts, packages/shared-types/src/errors/translation.messages.json, tools/gen/barrels.config.post-engine.json, docs/decisions/DT-024.md, docs/prompts/DT-024.md]
must_not_touch: [packages/queue/**, packages/ledger/**, packages/accepted-translation/**]
---
## Goal

A released file becomes a translated file in the structure the user gave, one unit at a time. A kill at any moment costs at most the engine call that was in flight, and no block is accepted whose numbers, units, links, code or identifiers differ from the source.

## Context

This is the stage that turns the parts of the walking skeleton into a pipeline: released file, format adapter, internal document, units, engine through the memo and the ledger, check, write back, stored output, job `succeeded`.

DECISIONS.md, "Machine translation does the translating, the LLM improves it": this stage makes no model call. DECISIONS.md, "Memoized requests, no translation memory": engine requests go through the memo (DT-029), and every engine call is in the ledger (DT-018). DECISIONS.md, "The user names the source language, detection is the fallback": detection runs only when the request leaves the language empty. Every input is converted into the one internal structure (DT-027), so the stage works on that document and knows no format.

This ticket registers three kinds of queue item by adding their handler directories (the registry is DT-021's): `prepare` (one per job: parse, split, store the document, blocks and units, enqueue one `unit` item per unit, in batches), `unit` (one unit of one stage) and `finalize` (one per job: write back, store the output, move the job to `succeeded`). DT-021 enqueues `finalize` when the last unfinished unit item of the job completes. Every row these handlers write, job events included, goes through `fencedWrite` (DT-021 A5), so a worker that lost its item writes nothing. The stored output is an object and no row, so it is written under a key that contains the attempt and becomes the job's output only when a fenced write records that key (DT-057 lists what passes the fence).

The property that fixes the order inside a `unit` item: every engine call has exactly one `reserved` and one `settled`, and a unit served without a call of its own writes no ledger rows and records where its text came from. So the handler looks for a settled success of its logical call, then asks the memo with `lookupOrClaim` (DT-029). On `hit` it writes the unit result with `text_source` set to `memo`, or to `shared_call` when it had to wait for another caller's call, and no ledger row. On `claimed` it is the caller: it reserves, calls the engine, and in one fenced write settles, stores the memo entry, writes the result with `text_source` set to `engine` and completes the item. Two units with equal text in one job therefore end with one engine call, one ledger pair and two unit results.

The work of `prepare` grows with the document, so it is never one transaction. The handler writes the document row first, then the blocks and the units with their `unit` items in batches of at most the rows per fenced transaction of the deadlines module (DT-095), each batch one `fencedWrite` that holds the unit rows of the batch together with their queue items. A batch is idempotent: units have a position in the document and a unique key on document and position, an item has a singleton key on unit and stage (DT-021 A3), and a batch whose rows exist is skipped. A `prepare` item delivered again therefore continues after the last batch that committed and writes nothing twice. A unit whose batch committed may start before the last batch is written; `finalize` cannot be enqueued early, because the completion function counts unfinished units only once the document row carries the mark that the last batch committed, which the last batch sets in its own transaction.

This ticket declares two stages, `engine` and `detect`, both with the policy `resend` (DT-018 A2): an engine call is free and memoized, so when an item is delivered again and an earlier attempt is reserved with no settlement, the call is sent again as a new attempt. The logical call of `engine` is (job, unit, `engine`). Detection is an engine call too, with the logical call (job, job, `detect`), so it is in the ledger and a `prepare` item delivered again finds its settled success and does not detect a second time.

A block's translation is attached only as an `AcceptedTranslation` (DT-058). After the engine, a block goes through the post-engine steps: a port defined here, with steps discovered by a generated barrel from `packages/<name>/src/post-engine-step.ts`, each with a declared order. The glossary correction (DT-096) and the improvement stage (DT-080) are such steps. A step that declares itself queued runs as a `unit` item of its own stage, enqueued in the transaction that completes the engine stage of that unit, so `finalize` waits for it. With no step registered the stage is complete on its own. A step may also contribute to the engine request before it is sent: the fields it returns (for the glossary, the terminology hint and the glossary field of the memo key) are passed to the engine adapter and into the memo key, so the stage itself knows nothing about glossaries.

## Acceptance

A1. When a `prepare` item is handled, the system shall parse the released file, split it, store the document, its blocks and its units, and enqueue one `unit` item per unit, in batches of at most the configured rows per fenced transaction, each batch one fenced write that holds the units of the batch together with their items; a `prepare` item delivered twice, or killed between two batches and delivered again, shall leave one set of units and one item per unit, and no `finalize` item shall exist before the last batch has committed. → test: apps/worker/src/translate/prepare.int.spec.ts::a document of five batches prepared twice, and one killed after the second batch and delivered again, each end with one set of units and one queue item each, and units finished before the last batch enqueue no finalize

A2. The system shall write exactly one `reserved` and one `settled` event for every engine call it makes and none for a unit served from the memo or from another caller's in-flight call, whose row shall record `text_source` as `memo` or `shared_call`, with the memo key including the request fields contributed by the registered steps, so that two units with equal text in one job, handled one after the other or at the same time by two workers, end with one engine call, one ledger pair and two unit results. → test: apps/worker/src/translate/unit-order.int.spec.ts::two units with equal text give one engine call, one ledger pair and two results with their text sources

A3. If a unit is delivered again while an earlier attempt of its engine call is reserved with no settlement, or is settled with an error status, then the system shall send it as a new attempt, so that after a kill between `reserved` and `settled` the ledger shows the abandoned attempt plus exactly one new reserved and settled pair and the job ends `succeeded`, and units settled with success before the kill are not sent again. → test: apps/worker/src/translate/resume.int.spec.ts::a kill inside an engine call is resent once and settled units are not resent

A4. If a block fails the `AcceptedTranslation` check or its unit fails the length-ratio check, then the system shall leave it out of the memo, pass it with the difference to the post-engine steps in their declared order, and when no step returns an accepted text keep the source text with the flag `kept_source`, and the status and the output metadata shall list every flagged block. → test: packages/translate/src/stage/failed-block.int.spec.ts::a failing block is not memoized, reaches the steps in order and keeps its source with a flag

A5. When a unit item completes, the system shall append one job event with the unit's position, its stage and the totals in the fenced write of the completion, so that a handler that lost its item appends none. → test: apps/worker/src/translate/events.int.spec.ts::one event per completed unit item is stored with the completion

A6. When the request carries a source language, the system shall use it and make zero detection calls; when it carries none, the system shall detect once on a sample during `prepare`, as a call of the stage `detect` with its `reserved` and `settled` pair, store the result with `source_language_origin` set to `detected`, and make no second detection call when `prepare` is delivered again; if detection is undetermined, then the system shall fail the job with `source_language_required` and a message that asks for the language; and if the pair is not on the engine's list, then the system shall fail the job with `unsupported_language_pair`, in each failure before any unit is enqueued. → test: packages/translate/src/stage/source-language.int.spec.ts::a given language causes zero detect calls, an empty one is detected once across two deliveries of prepare and an undetermined one fails with its code

A7. When a `finalize` item is handled, the system shall write the document back through the adapter, store the output through the file store under a key that contains the item's attempt, and in one fenced write record that key on the job, move the job to `succeeded` and complete the item, with the output in the format and structure of the input and readable only through the key the job row names; a `finalize` item delivered twice shall leave one output that the job names; a `finalize` handler that lost its item shall change neither the job's output key nor the bytes under it; and if the write back or the store fails, then the system shall fail the job with a code from the catalogue and leave no output marked as done. → test: apps/worker/src/translate/finalize.int.spec.ts::finalize delivered twice gives one named output, a stale finalize changes nothing the job points to, and a failed write back gives a failed job with a code

A8. If the share of a job's blocks that kept their source text passes the configured low-confidence share, then the system shall finish the job as `succeeded` with the flag `low_confidence` and the count of such blocks, and the status resource shall return both. → test: packages/translate/src/stage/low-confidence.int.spec.ts::a job with many flagged blocks is marked low confidence with its count

## Test plan

Integration tests run on Jest (ADR 0014) against a real PostgreSQL, with the real queue, ledger and memo packages and the engine fake from DT-028, which records every call and can be scripted to fail or to hang. No model provider is involved. Post-engine steps in these tests are test doubles registered through a temporary barrel.

A3 has three cases. The worker process is killed with SIGKILL while the fake holds an engine call, by the pid recorded at spawn; after a restart the fake has received that unit once more and no other unit. The fake answers 500 past the engine adapter's own retry, the attempt is settled with an error status, and the next delivery ends settled once with success. A unit settled with success is delivered again by hand and makes no engine call.

A2 has three cases. The two equal units run one after the other: the second is a `hit` with `text_source` `memo`. They run at the same time in two worker processes: one is the caller and the other waits and gets `shared_call`. And the caller is killed inside the engine call, by the pid and start time recorded at spawn, while the other waits: the waiter gets `claimed` within the lease, reserves, calls and settles, and after the restart the killed unit is a `hit`; the ledger then holds the abandoned `reserved` of the killed attempt and exactly one pair. In every case the test counts engine calls at the fake and asserts that the number of `settled` rows equals it.

An architecture test over `apps/worker/src/translate` and `packages/translate` asserts that the adapter's translate and detect are called in one module, only with a held claim or inside the detection call, and only after a reservation, and that translations are attached only through `packages/accepted-translation`.

Readers. A3 reads the ledger rows this stage writes through the reader of DT-018. A5 writes the job events whose reader is DT-044. The flagged-block list of A4, the `text_source` of A2 and the `low_confidence` flag of A8 are read by the status resource (DT-040) and by the cost report (DT-064); each test asserts through the read function those consumers use. A1 is the reader test for the stored units: `unit` items load them in a new process.

Mutation for A1: enqueue the unit items after the batch's transaction commits; the prepare test goes red with units and no items after a kill between the two. Second mutation: write all units in one fenced write; red on `fenced_batch_too_large` (DT-021 A5). Third mutation: set the last-batch mark in the first batch; red with a `finalize` item while units are still to be written.

Mutation for A2: reserve before asking the memo; the equal units test goes red with two ledger pairs for one engine call. Second mutation: let a waiter whose wait ended with `claimed` call the engine without reserving; the killed-caller case goes red with an engine call that has no `reserved` row.

Mutation for A3: skip the resend when a reserved attempt exists; the kill case goes red on its deadline. Second mutation: treat an error-settled attempt as settled; the 500 case goes red on its deadline.

Mutation for A4: store the engine output in the memo before the check; the failing block test goes red on the memo row.

Mutation for A6: call detection unconditionally; the zero detect calls assertion goes red. Second mutation: detect without the settled-success lookup; the two-deliveries case goes red with two detection calls.

Mutation for A7: mark the job `succeeded` before the output is stored; the write back failure case goes red. Second mutation: store the output under a key of the job alone, without the attempt; the stale-finalize case goes red, because the paused handler's put replaces the bytes of the completed job. Third mutation: record the output key in a transaction of its own before the fenced write; the stale-finalize case goes red with the job pointing at the stale object.

The stale-finalize case of A7 pauses a `finalize` handler after write back and before its put, lets the item expire and another worker finish the job, and resumes it. The fake step in that test gives each attempt a different text, so replaced bytes are visible. The put of the stale handler lands under its own attempt's key, its fenced write is refused with `stale_attempt`, and the download route still serves the bytes of the completed attempt. After its fenced write commits, the completing handler deletes the objects under the job's output prefix that the row does not name.

Mutation for A8: drop the share comparison; the low-confidence test goes red.

## Must not

Call a language model from this stage. Attach a translation to a block by any path other than `AcceptedTranslation`. Memoize a block that failed the check. Call the engine without a held claim and a reservation, or touch the queue library or the ledger tables directly: the stage goes through the memo of DT-029 and the functions of DT-018 and DT-021. Write a ledger row for a unit that made no engine call. Write anything from a handler outside `fencedWrite`. Catch a unique violation of the ledger to continue. Mark a job `succeeded` while its output is missing or partial. Finish a job with many unchecked blocks without the `low_confidence` flag.

## Out of scope

The check itself and its thresholds (DT-058). Re-delivery, the paused-worker proofs and attempt counting (DT-057). The response check of the engine adapter that refuses a garbage answer (DT-028). The terminal job event, which the transition function of DT-020 appends with every state change. Repairing a failing block (DT-080). The glossary (DT-096, DT-026). PDF jobs, which have their own handlers (DT-038, DT-039). Streaming the events to a client (DT-044). Cost reports (DT-064).

## Open questions

- A block that still fails the check after every step. Default: it keeps the source text with the flag `kept_source`. A product choice to fail the whole job on one such block would change A4 and A8.
- Whether a job with flagged blocks ends as `succeeded`. Default: yes, with the flagged blocks listed in the status and next to the download, because the rest of the document is usable.
- The low-confidence share. Default: 20 percent of translatable blocks, set in the slice of DT-058; the quality run of DT-060 lists weak language pairs, and its numbers would move this value.
- Size of the sample used for detection. Default: the first 2000 characters of translatable text.
