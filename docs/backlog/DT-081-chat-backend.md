---
id: DT-081
title: Add a chat that edits a finished translation through tools
status: proposed
priority: P2
size: M
risk: high
epic: EP-04
depends_on: [DT-040, DT-080]
owns: [packages/chat/**, apps/api/src/chat/**, apps/worker/src/chat/**, packages/db/prisma/schema/chat.prisma, packages/db/prisma/migrations/*_chat/**, docs/decisions/DT-081.md, docs/prompts/DT-081.md]
must_not_touch: [packages/improve/**]
---
## Goal

A user who has a finished translation can ask for changes in plain words, for example a more formal tone or a different word for a recurring term. An agent applies the request to the blocks of that translation through tools, and every change is checked by code and kept as a new revision.

## Context

The brief lists "editing a translation before download" among the ideas. DECISIONS.md, "Machine translation does the translating, the LLM improves it": the language model improves the text and powers chat. This ticket is the chat.

The chat reuses the tools and the acceptance rule of the improvement stage (DT-080): an edit becomes a block's text only through `AcceptedTranslation` (DT-058), so a chat turn cannot drop a number or an identifier. The chat agent is an `@openai/agents` Agent run through the model provider of DT-068 with the stage `chat`, so its model calls are in the ledger and under the document's cap. Document text in prompts goes through the fence (DT-051) when that ticket has landed.

A chat turn takes longer than a request should stay open, so a turn is a queue item of the kind `chat-turn`, which this ticket registers by adding `apps/worker/src/chat/handler.ts` (the registry is DT-021's), and the reply arrives through the status of the turn. This ticket declares the stage `chat` with the policy `outcome-unknown` (DT-018 A2), so the rule of DT-068 applies to its calls. As in DT-080, each completed model turn is stored with its input items and its output under (job, chat message, model turn index) in the fenced write that settles its call (DT-021 A5), and a resumed chat turn replays the stored model turns and requests only the first missing one. A worker that was paused in the middle of a turn and lost the item cannot store a model turn, apply an edit or create a revision when it wakes up.

## Acceptance

A1. When a user posts a message to the conversation of a job in the state `succeeded`, the system shall answer 202 with a turn resource, enqueue one `chat-turn` item for it in the transaction that stores the message, and for a job in any other state refuse the message with a specific code. → test: apps/api/src/chat/turns.int.spec.ts::a message on a finished job starts a turn and a message on a running job is refused

A2. When the agent applies edits in a turn, the system shall accept each edit only through `AcceptedTranslation`, keep the block's text when an edit fails the check, and report in the turn which blocks changed and which edits were refused. → test: packages/chat/src/apply.spec.ts::an edit that drops a number is refused and reported

A3. When a turn changes at least one block, the system shall create a new output revision of the job, keep every earlier revision downloadable through `getOutput`, and leave the revisions unchanged when a turn changes nothing. → test: packages/chat/src/revisions.int.spec.ts::two turns give three downloadable revisions with distinct content hashes

A4. The system shall make every model call of a turn through the gateway with the stage `chat`, and if the cap is reached then the system shall end the turn with `budget_exceeded` and keep the edits already accepted. → test: packages/chat/src/budget.int.spec.ts::a turn that reaches the cap ends with the code and keeps accepted edits

A5. If an account requests the conversation, a turn or a revision of another account's job, then the system shall answer 404. → test: apps/api/src/chat/authz.int.spec.ts::every chat route answers 404 for another account

A6. When a conversation is reloaded after a restart, the system shall return the same turns in order, each with its message, its reply, its state and the block ids it changed. → test: packages/chat/src/reader.int.spec.ts::a reloaded conversation equals what was written

A7. When the worker is killed during a turn and started again, the system shall replay the stored model turns and request only those with no stored output, so that no settled model turn is requested again and the chat turn ends with one revision, with a provider fake that returns different text when the same input is sent twice; and if a worker paused between two model turns resumes after another worker took the item, in both variants, then the system shall refuse its writes with `stale_attempt` naming both attempts and end with the other worker's revision only. → test: packages/chat/src/resume.int.spec.ts::a killed turn resumes to one revision, and a paused worker's late writes are refused in both variants

## Test plan

All tests run on the fake provider with scripted tool calls, against PostgreSQL and the real queue and ledger packages. The agent's tool list is the closed list of DT-080 restricted to the job of the conversation; a test asserts that a block id of another job is refused.

Conversations, turns, stored model turns and revisions are durable records. A6 is the reader test for conversations and turns, A7 for the stored model turns, and A3 for revisions.

The handler's deadline comes from the deadlines module (DT-095). A test asserts that nothing under `packages/queue` names the kind `chat-turn`.

Mutation for A7, fence: create the revision on a connection of its own; the paused-worker case goes red with two revisions.

Mutation for A2: write the agent's text to the block directly; the apply test goes red.

Mutation for A3: overwrite the current output in place; the revisions test goes red on the count.

Mutation for A4: call the provider adapter directly; the budget test goes red because no `chat` rows are in the ledger.

Mutation for A5: remove the account filter from the conversation query; the authorization test goes red.

Mutation for A7: derive the revision id from the clock in place of the turn id; the resume test goes red with two revisions. Second mutation: identify a model call by the content of its request; the resume test goes red with a settled model turn requested again.

## Must not

Let a turn act on any job other than the one its conversation belongs to. Give the chat agent a tool that the improvement stage does not have. Change a block outside `AcceptedTranslation`. Delete a revision when a newer one is created.

## Out of scope

The chat panel (DT-082). Streaming of partial replies. Chat on a job that is still running. Questions about anything other than the translation of this job.

## Open questions

- Scope of chat. Default: edits to the translation of one job only; it is not a general assistant, and a message that asks for something else gets a reply that says so with no model call beyond the first.
- Whether a turn may change the source language reading or re-run the engine. Default: no, a turn edits translated blocks only.
- Chat availability on the MCP door. Default: the web door only in the first version; an editor user already has an assistant and can re-submit with a glossary.
- Retention of conversations. Default: kept with the job and deleted with it.
