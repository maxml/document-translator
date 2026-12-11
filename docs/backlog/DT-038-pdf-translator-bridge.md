---
id: DT-038
title: Bridge the PDF engine's translator calls to our pipeline
status: proposed
priority: P0
size: M
risk: high
epic: EP-03
depends_on: [DT-024, DT-059, DT-094]
owns: [docs/contracts/pdf-translator-bridge.md, packages/pdf/src/bridge/**, services/pdf-engine/bridge/**, apps/worker/src/pdf-bridge/**, docs/decisions/DT-038.md, docs/prompts/DT-038.md]
must_not_touch: [packages/pdf/src/runner/**, packages/engine/**]
---
## Goal

Every string the PDF engine wants translated passes through the same memoized, ledgered and checked translation path that Markdown uses, and the formatting markers the engine puts into those strings come back exactly as they went in.

## Context

DECISIONS.md, "An existing project handles PDF, attached as a submodule": the PDF engine is an existing project with a thin adapter. DECISIONS.md, "Machine translation does the translating, the LLM improves it": translation is done by the deterministic engine, and the PDF engine's own language-model features stay off. The project has one internal document structure that holds the text of every input, PDF included.

The PDF engine extracts paragraphs, replaces inline formatting and formulas with placeholders, and asks a translator for each string. It can call any command for that, and it hands the command only the text of the string on standard input (ADR 0023). The bridge is that command plus the internal endpoint behind it. The bridge listener is started by a start-up hook of the worker (`apps/worker/src/pdf-bridge/startup.ts`, discovered by the generated barrel), so no shared start-up file is edited, and the worker is the one other member of the engine's internal network (DT-030).

The engine issues its requests concurrently and passes neither a page nor a position, and it asks for a repeated string again each time: in the nine-page run of `tools/probes/pdf-engine/` 154 requests held 144 distinct strings, one of them seven times. A bridged string is therefore identified by its text within its job: the block id is derived from the job id and the hash of the source text, and a string the document contains several times is one block. This block id is the ledger subject of the PDF path (DT-018). The block row keeps, per run token, how many times the string was asked for, and its occurrence count is the largest of those numbers, so a run that starts again does not double it.

A PDF goes through the engine once (ADR 0023: page ranges cost twice the time and a killed run leaves nothing to resume). Everything that happens to a string therefore happens inside its bridge call, and it happens once per block, however many calls ask for the string at the same moment. The first call for a block takes the block claim: in a fenced write, the block row moves to the state `working` with the run token and the attempt of its holder. A claim held under a run that is no longer the item's active attempt is taken over at once. Every other call for that block waits for the row to carry an answer and returns it. The holder works in this order: the engine stage of DT-024 (settled-success lookup, memo lookup or claim, and only a caller that holds the memo claim reserves and calls); then the acceptance check of DT-058; then the registered post-engine steps for that block, which is where the glossary (DT-096) and the improvement agent (DT-080) work on a PDF; then one fenced write that stores the answer on the block and ends the claim. A block that already carries an answer is answered from the row with no work. So N concurrent requests for one string give one engine call, one agent run, one set of ledger pairs and N equal answers.

The post-engine steps of a bridge call run under a wall-clock budget, the bridge improvement budget of the deadlines module. A count of turns times a provider timeout would be far longer than the engine waits, so the turn cap of the unit path does not bound this call. The budget is what the engine's translator timeout leaves after the longest wait for a memo claim, one engine call with its retry and a margin: with the shipped values, 300 less 75, less 65, less 20, which is 140 seconds. When the budget ends, the agent run is aborted: a model request in flight is cancelled and its attempt is settled with the status `aborted` and an unknown cost (DT-022 A7), so no attempt is left with `reserved` alone; the block keeps the accepted machine translation with the flag `not_improved` and the reason `improvement_budget`; and the bridge answers. The engine therefore always gets its answer before its own timeout, and the run goes on.

Placeholders have the single shape `{vN}`. In the placeholder run of `tools/probes/pdf-engine/` the translation engine returned them intact in 96 of 98 requests and altered one in none; the two failures were whole answers replaced by a garbage string, which the engine adapter now refuses (DT-028). No placeholder protection is built. The criterion stays: placeholders in equal placeholders out, and a string that fails it keeps its source text.

The bridge runs inside the `pdf-run` handler's hold on its queue item, and it has to know which run is calling. A call carries the run token: the row of that token was committed before the child was started (DT-059 A1), the supervisor hands the token to the child in its environment, and the translator command sends it with every request. The bridge keeps a registry from run token to the `HeldAttempt` of the handler that started the run; the handler of DT-039 adds its entry when the run starts and removes it when the run ends. A call whose token is not registered, or whose run is not the item's active attempt, is refused and writes nothing, so a child left over from an earlier attempt cannot write under the new one. Every durable write of a call (the ledger pair, the memo entry, the block, an agent turn) goes through `fencedWrite` of DT-021 with the registered `HeldAttempt`. A bridge whose handler no longer holds the item can write nothing.

The engine waits synchronously for each answer and ends a translator command that outlasts its translator timeout, which the start command sets explicitly to the value of the deadlines module, 300 seconds (DT-030 A7 reads it back). The bridge deadline, the improvement budget and that timeout are values of the deadlines module, and the relation between them, the memo claim lease and the engine call is checked once at start-up by DT-057 A6. The stand-in engine used in CI ends a translator command at the same configured timeout (DT-059), so a bridge that answers too late fails in CI as it would on the real engine.

## Acceptance

A1. When the PDF engine asks for a translation, the system shall serve it through the stage functions of DT-024 and do the work of a block once: when a flagged string is requested three times at the same moment and once more later, the system shall make one engine call and one agent run, write one `reserved` and one `settled` event per engine call and per model call under the block id as subject, give all four requests the same answer, and record the block's `text_source`. → test: apps/worker/src/pdf-bridge/bridge.int.spec.ts::a flagged string requested three times at once and once later gives one engine call, one agent run, one ledger pair per call and four equal answers

A2. The system shall return, for every bridged string, the same `{vN}` placeholders with the same counts as the request contained, on a fixture with bold text, formulas and table cells and on the placeholder-bearing strings recorded by the probe, and shall build no placeholder substitution of its own. → test: packages/pdf/src/bridge/placeholders.int.spec.ts::placeholders in equal placeholders out for every string of the fixture and of the recorded probe strings; and `node tools/docs/contracts.mjs --check` exits 0 with the boundary `pdf-translator-bridge` present, from this ticket's fragment `docs/contracts/pdf-translator-bridge.md` (the format of DT-094 A4), whose conformance test is this one

A3. If the answer for a bridged string is refused by the engine adapter's response check or fails the acceptance check of DT-058, then the system shall answer the engine with the source text, store the block with the flag `kept_source`, and write no memo entry, and the numbers in the cells of the fixture table shall come back equal under that check. → test: packages/pdf/src/bridge/refused-answer.int.spec.ts::a garbage answer and a lost number each keep the source text, flag the block and leave the memo empty

A4. If a request reaches the bridge endpoint from outside the PDF engine's internal network, without a run token, with a token that no handler registered, or with the token of a run that is not the active attempt of its queue item, then the system shall refuse it, translate nothing and write nothing, so that a child left from an earlier attempt of a job gets no answer after a newer attempt has started. → test: apps/worker/src/pdf-bridge/auth.int.spec.ts::a call without a token, with an unknown token and with the token of a superseded run of the same job is refused and writes nothing

A5. The system shall start the PDF engine with its glossary auto-extraction and every language-model feature switched off, with its own cache ignored and with the translator timeout set to the value of the deadlines module, and a start command that leaves one of the first three on or the timeout unset shall be refused. → test: packages/pdf/src/bridge/start-flags.spec.ts::a start command with auto-extraction, a model feature or the engine cache on, or without the translator timeout, cannot be constructed

A6. If the model provider stalls while a flagged string is being improved, then the system shall end the agent run at the bridge improvement budget, settle every attempt it reserved or record it under the outcome-unknown rule, store the block with the accepted machine translation, the flag `not_improved` and the reason `improvement_budget`, and answer before the engine's translator timeout, so that the run continues; and if the engine stage itself has no answer at the bridge deadline, then the system shall fail the job with a code from the catalogue and produce no output file for it. → test: apps/worker/src/pdf-bridge/timeout.int.spec.ts::with a stalled provider the bridge answers inside the translator timeout, the run finishes, the block is flagged not improved and no attempt is left reserved alone

A7. When a string is bridged, the system shall store it as a block of the job's internal document whose id is derived from the job id and the hash of its source text, with an occurrence count equal to the largest number of requests for it in one run, so that the same document bridged twice with its requests in a different order gives the same block ids and the same counts, and a reader shall return those blocks with source text, accepted text, flags, text source and occurrence count after the worker restarts. → test: apps/worker/src/pdf-bridge/blocks.int.spec.ts::two runs with shuffled request order give equal block ids and equal occurrence counts and the reader returns them after a restart

A8. If the worker that serves a bridge call no longer holds the `pdf-run` item at the attempt it fetched, whether another worker has completed the item or has fetched it and is still running, then the system shall refuse the block store, the ledger events and the memo entry of that call with `stale_attempt` naming both attempts, and the rows written by the other worker shall stand unchanged. → test: apps/worker/src/pdf-bridge/stale.int.spec.ts::a worker paused between two bridged strings is refused in both variants and nothing of its second string is stored

## Test plan

Integration tests run the endpoint against PostgreSQL with the engine fake, so call counts are exact. The placeholder and table fixtures run with a logging bridge that records every string sent and returned; the recorded pairs are the test's evidence. A2 also replays the placeholder-bearing strings of the probe, committed as a fixture. One run of A2 and A3 against the real translation engine container is part of the nightly job, because the fake cannot show what the real engine does.

A3 uses the exact lines from the probe that produced the garbage answer and the two lines that lost a number, with the engine fake scripted to return the recorded answers.

A1 runs with the fake provider scripted to propose one edit and the detectors of DT-080 flagging the string. The three concurrent requests are released together by a barrier in the engine fake. The test counts calls at the engine fake and at the provider fake, reads the ledger through the reader of DT-018 and asserts no second attempt of any logical call. A second case kills the holder of the block claim inside its engine call: the run restarts (it is one unit of recovery), and the new run's first call for the block takes the claim at once, because the earlier holder's run is no longer the active attempt.

A6 uses a provider fake that accepts the request and never answers, an engine fake that answers at once, and the stand-in engine with the translator timeout of the deadlines module. It measures the time from the engine's request to the bridge's answer and asserts it is under the translator timeout, that the stand-in did not end the command, that the run produced its output, that the block reads `not_improved` with its reason through the reader of A7, and that the ledger reader of DT-018 lists no attempt of this job in the state `reserved` alone. A second case stalls the engine fake past the bridge deadline and asserts a failed job with a code and no output.

A7 is the reader test for the bridged blocks as a durable record: DT-039 builds the internal document from that reader, and the status resource lists flagged and improved blocks with their occurrence counts from it. The test sends the fixture's strings twice, as two runs with two tokens, in two different orders, with one string asked for three times in each run, and asserts the count is three after both.

A8 pauses worker A after its first bridged string is stored and before the second, lets the item expire and worker B fetch it, and resumes A. Variant one: B has completed the item. Variant two: B is still running. In both, A's second string ends with `stale_attempt` carrying A's and B's retry counts, the ledger holds no event of A written after the pause, and B's block rows are unchanged.

Mutation for A1: call the engine adapter directly from the bridge; the test goes red on the engine call count. Second mutation: drop the block claim; the test goes red with three agent runs and three reservations in the stage `improve` for one turn.

Mutation for A2: reorder or drop a placeholder in the scripted answer and accept it; the placeholder test goes red.

Mutation for A3: store the refused answer in the memo; the refused-answer test goes red on the memo row.

A4's third case starts a run, lets the item be delivered again so that a second run with a new token is registered, and then sends a request with the first token: it is refused, and no block, ledger or memo row changes.

Mutation for A4: authenticate by the job in place of the run token; the superseded-run case goes red because the old child's request is served under the new attempt.

Mutation for A6: bound the agent by its turn count in place of the wall clock; the timeout test goes red because the stand-in engine ends the translator command first. Second mutation: abort the agent without settling its request in flight; the test goes red on an attempt left `reserved` alone.

Mutation for A7: key the blocks by arrival order; the shuffled run goes red with different block ids. Second mutation: add one to the occurrence count on every request; the second run goes red with a count of six.

Mutation for A8: write the block with a plain transaction in place of `fencedWrite`; both variants go red with a block written by the stale worker. The architecture test of DT-057 goes red on the same patch.

## Must not

Translate a PDF string through any path other than the DT-024 stage functions. Write a block, a ledger event or a memo entry outside `fencedWrite`. Expose the bridge endpoint on a published port or on the default compose network. Log the text of bridged strings. Build placeholder substitution. Pass a refused answer to the engine as if it were a translation without flagging the block. Authenticate a call by anything other than the run token. Run the post-engine steps for a block in two calls at once. Let a bridge call outlast the bridge deadline.

## Out of scope

The engine service (DT-030) and the runs inside it (DT-059). The PDF adapter and the job handler (DT-039). Recovery after a kill (DT-065). The improvement agent (DT-080) and the glossary step (DT-096), which this bridge calls as registered post-engine steps. The response check of the engine adapter (DT-028) and the numbers check (DT-058).

## Open questions

- Where the internal endpoint is hosted. Default: in the one worker container of this version, listening only on the engine's internal network (DT-030 states the one-worker limit). Two workers would each need to be a member of that network, and the supervisor would then tell a run which worker's endpoint to call.
- How much improvement fits in the budget. Default: 140 seconds, which is one model call with its retry at the shipped provider timeout, so a PDF block gets one improvement attempt and often a single turn; the README says so (DT-070). A faster provider setting would allow more turns inside the same budget.
- Equal strings in one document. Default: one block, one translation for every occurrence, because the engine gives the bridge nothing that tells occurrences apart. A string that needs a different translation in two places would change the id only if the engine started passing a position.
- Which catalogue code a bridge timeout maps to. Default: `pdf_engine_failed` with a detail that names the bridge timeout.
