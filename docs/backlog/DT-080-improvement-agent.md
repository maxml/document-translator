---
id: DT-080
title: Improve the machine translation with an agent that calls tools
status: proposed
priority: P0
size: M
risk: high
epic: EP-04
depends_on: [DT-024, DT-068]
owns: [packages/improve/**, apps/worker/src/improve/**, packages/config/src/slices/improve.ts, packages/db/src/schema/improve.*, packages/db/migrations/improve/**, docs/decisions/DT-080.md, docs/prompts/DT-080.md]
must_not_touch: [packages/translate/**, packages/llm/**, packages/accepted-translation/**]
---
## Goal

After the engine has translated a document, an agent built on the OpenAI Agents SDK repairs the blocks that deterministic checks flagged. The agent chooses per block which tool to call, and code decides whether its edit is accepted.

## Context

The brief requires that "at least one stage of the pipeline uses the OpenAI Agents SDK with tool calling, somewhere an agent genuinely earns its place over a plain completion", and asks "where is it just an expensive if". This is that stage, and the README (DT-070) explains the choice from this ticket.

DECISIONS.md, "Machine translation does the translating, the LLM improves it". The SDK is `@openai/agents`, the JavaScript package of the OpenAI Agents SDK, running in the worker (ADR 0002). The agent here is an `Agent` of that package, its tools are registered on it, and its `Runner` executes the loop. Model calls go through the model provider that DT-068 exports, so each is in the ledger and under the cap.

Why an agent here. The engine translates each sentence without its neighbours, so it turns product names into common words, translates table headers without the table, and drifts in terminology across a long document. Which of those happened to a block, and what is needed to fix it, differs per block: one needs the neighbouring text, one needs the glossary, one needs only a number put back. A plain completion would be handed everything every time. The agent asks for what the block needs, and every candidate it produces goes through the same numbers-and-identifiers check as engine output (DT-058). A block the engine got right is not sent to the model.

The stage is a post-engine step of DT-024, registered through `packages/improve/src/post-engine-step.ts` and declared as queued: it runs as a `unit` item of the stage `improve`, and the job's `finalize` waits for it. It receives the blocks of the unit that failed the check and the blocks its own detectors flag.

The brief also asks how a document that does not fit one context window stays coherent across the seams. The answer here is a document-level term sheet: decisions about names and terms are written once and read by every later unit through a tool.

This ticket declares the stage `improve` with the policy `outcome-unknown` (DT-018 A2), so the rule of DT-068 applies to its calls whichever handler makes them. On the unit path that handler is the `unit` item of this stage. On the PDF path the same step runs inside the bridge call of the `pdf-run` item (DT-038, DT-039), with the bridged block as the subject.

A resumed agent run cannot rely on the model repeating itself. Each completed turn, with its input items and its output, is stored under (job, block, turn index) in the fenced write that settles its call (DT-021 A5), and that key is the subject of the ledger's logical call. After a kill, the stored turns are replayed into the run and only the first missing turn is requested. A worker that was paused between two turns and lost its item cannot store a turn or settle a call when it wakes up: the fenced write refuses it, so the turns of the worker that took over are never overwritten.

## Acceptance

A1. When a unit reaches this step, the system shall send to the agent only the blocks that failed the `AcceptedTranslation` check or were flagged by a deterministic detector (untranslated or mistranslated names, table cells without context, terminology drift against the term sheet), and a block with no flag shall cause no model call. → test: packages/improve/src/select.spec.ts::only flagged blocks reach the agent

A2. The system shall register a closed list of tools, `get_context(blockId)`, `check_invariants(blockId, candidate)`, `lookup_glossary(term)`, `read_term_sheet()`, `record_term(source, target)` and `propose_edit(blockId, text)`, on an `@openai/agents` Agent and execute them through its Runner with the model provider of DT-068, and an architecture test shall fail when `packages/improve` does not import `@openai/agents` or constructs a provider client of its own. → test: packages/improve/src/agent.spec.ts::the agent is an SDK Agent run by the SDK Runner with exactly the closed tool list

A3. If an edit proposed by the agent fails the check, then the system shall keep the block's previous text, and a block that still fails after the repair turns are used shall keep the source text with the flag `kept_source`; an edit shall become the block's translation only through the `AcceptedTranslation` constructor; and the number of blocks whose text this stage changed shall be stored with the job as `improved_blocks` and returned by the read function the status resource uses. → test: packages/improve/src/accept.int.spec.ts::a failing edit changes nothing, an unrepaired block keeps its source with the flag, and the count of improved blocks is read back

A4. When the agent records a term decision in one unit, the system shall return that decision to every unit of the same job handled afterwards through `read_term_sheet`, and the sheet shall be read back unchanged after a worker restart. → test: packages/improve/src/term-sheet.int.spec.ts::a term recorded in one unit is read in a later unit after a restart

A5. The system shall make every model call of this stage through the gateway with the stage `improve`, and if the cap is reached or the gateway answers `provider_not_configured`, then the system shall stop improving, complete the unit, let the job finish as `succeeded` with the accepted text so far, and attach a note that names the reason. → test: packages/improve/src/budget.int.spec.ts::reaching the cap finishes the job on the accepted text with a note

A6. If the agent loop reaches the configured maximum number of turns for a block, then the system shall stop the loop for that block and apply A3. → test: packages/improve/src/loop.spec.ts::a scripted agent that never proposes an edit is stopped at the turn limit

A7. When the worker is killed during improvement and started again, the system shall replay the stored turns of each block into the run and request only turns that have no stored output, so that no settled turn is requested again and no accepted edit is lost, with a provider fake that returns different text when the same input is sent twice; and if a worker paused between two turns resumes after another worker took the item, whether that worker has completed it or is still running it, then the system shall refuse the paused worker's turn store and `settled` write with `stale_attempt` naming both attempts and keep the other worker's turns. → test: apps/worker/src/improve/resume.int.spec.ts::after a kill no settled turn is requested again, and a paused worker's late turn is refused in both variants

A8. While tests run, the system shall keep the SDK's tracing off, and in every environment tracing shall export nothing off the host unless a setting enables it. → test: packages/improve/src/tracing.spec.ts::tracing is off in tests and has no exporter by default

## Test plan

All tests run on the fake provider from DT-022 with scripted tool calls, so the order of tool calls and the candidate texts are fixed. The detectors of A1 are pure functions with table tests. A3, A4, A5 and A7 run against PostgreSQL with the real queue, ledger and gateway packages.

A7 uses a fake that appends a counter to every answer, so a repeated request is visible in the text. The test kills the worker process, by the pid recorded at spawn, after the second turn of a block is settled and while the third is in flight. After the restart it asserts three things: the fake received no request whose turn index is 1 or 2; the third turn was handled by the outcome-unknown policy of DT-068 as one new attempt; the block's final text is the one the stored turns plus the new turn lead to.

A7 also runs the paused-worker cases with two worker processes: the first is stopped with SIGSTOP after turn 2 of a block is stored and resumed with SIGCONT after the expiry, once when the second worker has completed the unit and once while the second worker holds the request of turn 3. In both the test asserts the error code with both attempt numbers, that the stored turn 3 carries the second worker's text, that the block's final text is the second worker's, and that each logical call has one `settled` success.

The stored turns and the term sheet are durable records. A7 is the reader test for the turns, and A4 for the sheet. The flag `kept_source` and the count `improved_blocks` are read by the status resource (DT-040) and listed with the output; A3 asserts both through the read function the status resource uses.

A fixture with one planted flagged block is exported from `packages/improve/src/__fixtures__/` for the PDF path: DT-039 uses it to prove at least one agent call on a PDF job.

Mutation for A1: send every block to the agent; the selection test goes red on the call count.

Mutation for A2: replace the Runner with a hand-written loop over the gateway; the agent test goes red on the architecture assertion.

Mutation for A3: write the agent's text to the block without the constructor; the acceptance test goes red.

Mutation for A5: let the stage throw on `budget_exceeded`; the budget test goes red because the job is `failed`.

Mutation for A6: remove the turn limit; the loop test does not end within its deadline and goes red.

Mutation for A7, fence: store the turn through an upsert on a connection of its own; the paused-worker cases go red with turn 3 overwritten by the stale worker's text.

Mutation for A7: store a turn after the transaction that settles its call; the resume test goes red with a settled turn requested again. Second mutation: derive the logical call from the content of the request; the test goes red the same way, because the fake's text differs on the second run.

## Must not

Call the provider outside the gateway. Store a turn, an edit or a term outside `fencedWrite`. Write the agent loop by hand in place of the SDK's Runner. Give the agent a tool that reaches the network, the file system or another job. Accept model output as a translation by any path other than `AcceptedTranslation`. Fail a job because improvement was unaffordable or unavailable. Send a block that passed every check and every detector to the model.

## Out of scope

Fencing of document text and checks on model output (DT-051). The check itself (DT-058). The model provider and the outcome-unknown policy (DT-068). Glossary storage and its post-correction (DT-026); until that ticket lands `lookup_glossary` answers from an empty table. Chat (DT-081). How improved text reaches a PDF (DT-039). Choosing the model (DT-060 measurements, then configuration).

## Open questions

- A block that fails the numbers-and-identifiers check after repair. Default: it keeps the source text with a flag, and the status and the output list it. A product choice to fail the job on such a block would change A3 here and A4 of DT-024.
- Maximum turns per block and blocks per agent run. Default: configuration values, 6 turns and one unit per run, revisited with the DT-060 numbers.
- Whether the detectors should also sample unflagged blocks for a quality pass. Default: no, a block the checks accept costs nothing. A weak language pair in the DT-060 report would be the reason to sample for that pair.
- Order of units in the improvement stage. Default: units are handled as the queue delivers them, so the term sheet favours whichever unit records a term first; a document where that gives inconsistent terms would be the reason to handle the stage's units of one job in document order.
