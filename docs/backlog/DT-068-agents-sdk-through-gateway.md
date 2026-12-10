---
id: DT-068
title: Run the Agents SDK through the gateway with a policy for unknown outcomes
status: proposed
priority: P0
size: M
risk: high
epic: EP-04
depends_on: [DT-019, DT-022, DT-057]
owns: [packages/llm/src/agents-provider/**, packages/llm/src/outcome-unknown/**, docs/evidence/provider-idempotency/**, docs/evidence/provider-smoke/**, docs/decisions/DT-068.md, docs/prompts/DT-068.md]
must_not_touch: [packages/ledger/**]
---
## Goal

An agent built on the OpenAI Agents SDK makes its model calls through the gateway, so every call is reserved, priced, capped and keyed like any other. A call that may have been billed without an answer is handled by one stated rule, once.

## Context

The brief's hard requirement is that "at least one stage of the pipeline uses the OpenAI Agents SDK with tool calling", and it also asks that "a retried unit of work must not double-bill". Left alone, an SDK run uses its own default client, which would pass by the ledger, the cap and the retry layer of DT-022. This ticket closes that path: the package `packages/llm` exports a model provider for `@openai/agents` (the JavaScript SDK, ADR 0002) that delegates each model call to the gateway, and no other package can construct a client.

A paid call has one failure that an engine call does not have. If the worker dies after the request left and before the answer was stored, the ledger shows `reserved` with no `settled`, and the provider may have billed it. When the item is delivered again, the earlier holder can no longer write: every `settled` row and every stored turn passes `fencedWrite` (DT-021 A5), which refuses an attempt that is no longer held, wherever in its run the earlier holder wakes up. So such an attempt is treated as outcome unknown at once, without waiting for the listing window of DT-018, which only feeds the on-call view. The policy belongs to the call stage: the paid stages are declared with `outcome-unknown` (DT-018 A2), this ticket implements what that policy does, and it applies to a model call whichever handler makes it, the `unit` handler of the improvement stage, the chat turn or the PDF run.

Whether the provider honours an idempotency key is not known from a run of ours. The key is sent, and a recorded live run answers the question.

## Acceptance

A1. When an `@openai/agents` Agent with one tool is run through the exported model provider, the system shall write one `reserved` and one `settled` event per model call with the stage and the subject the caller gave, and if the next call would pass the cap, then the system shall refuse it with `budget_exceeded` before any request leaves the process; and when the caller aborts the run through the abort signal it passed, the model call in flight shall be aborted through the gateway (DT-022 A7) and no further call shall start. → test: packages/llm/src/agents-provider/run.int.spec.ts::an agent run with one tool writes one ledger pair per model call, stops at the cap, and an aborted run settles its call in flight as aborted and starts no other

A2. The system shall leave the SDK with no default client, so that an Agent run without the exported provider fails before any request, and a provider client constructed outside `packages/llm` shall fail the architecture test. → test: packages/llm/src/agents-provider/architecture.spec.ts::a run on the default client fails and a client built in another package is reported

A3. The system shall send every paid request with an idempotency key equal to the ledger call id of its attempt, and whether the provider honours that key shall be shown by a recorded live run of two requests with one key, stored with its raw responses and billed usage. → command: `pnpm nx run llm:idempotency-probe` with the spend switch and the key set writes `docs/evidence/provider-idempotency/run.json` whose `sameKeyBilledTwice` field is `true` or `false`, and the README of that folder states the result

A4. If an item is delivered again while an earlier attempt of a logical call of a paid stage is reserved with no settlement, then the system shall apply the outcome-unknown policy exactly once for that logical call: one new attempt, counted against the per-document cap, and when that attempt also ends without an answer the block keeps its previous text; the abandoned attempt shall stay in the list the on-call view reads. → test: packages/llm/src/outcome-unknown/policy.int.spec.ts::an unknown outcome is retried once as a new attempt, counted against the cap and listed

A5. Where a provider key and the spend switch are set, the system shall make one agent run with one tool call against the real provider through the exported model provider and record the request ids, the usage and the ledger rows. → command: `pnpm nx run llm:provider-smoke` writes `docs/evidence/provider-smoke/run.json` with a non-zero settled cost and a tool call in the transcript, and exits non-zero when the ledger rows and the provider usage disagree

A6. If a worker running an agent is paused between its second and its third model call and resumes after another worker took the item, whether that worker has completed it or is still running it, then the system shall refuse the paused worker's late `settled` write with `stale_attempt` naming both attempts and leave one `settled` success per logical call, written by the other worker. → test: packages/llm/src/agents-provider/stale-run.int.spec.ts::a paused agent run cannot settle after its item was taken, in both variants

## Test plan

A1, A2 and A4 run on the fake provider of DT-022 against PostgreSQL with the real ledger and queue packages. In A1 the fake is scripted to answer with a tool call and then a final message, so the run makes two model calls and the ledger holds two pairs; the idempotency key header recorded by the fake equals each call id.

A4 kills the worker process, by the pid recorded at spawn, while the fake holds a model request, restarts it and asserts: one new attempt, the cap arithmetic includes both attempts' reservations, the policy marker prevents a third attempt after a second kill, and the abandoned attempt is returned by the outcome-unknown query of DT-018.

A6 runs two worker processes on the worker runtime of DT-057 (expiry, heartbeat and re-delivery are the real ones, which is why that ticket is a dependency) with the fake provider, which answers each attempt with a different text. The paused process is stopped with SIGSTOP after its second `settled` and resumed with SIGCONT after the expiry, by the pid and start time recorded at spawn. In the first variant the other worker has finished the run; in the second it holds a model request. The test asserts the error code with both attempt numbers, that the third call of the paused worker left a `reserved` row at most and no `settled`, and that the count of `settled` success rows per logical call is one. The same cases with stored turns are DT-080 A7.

Mutation for A1, abort: ignore the abort signal in the model provider; the run test goes red because the fake records a second request after the abort.

Mutation for A6: let the model provider settle through a transaction it opens itself; the stale-run test goes red with two `settled` success rows for one logical call.

A3 and A5 spend money. They run by hand with an explicit spend switch and are excluded from CI. A5 is required before submission: it is the one place where the real provider, the SDK and the ledger are exercised together, and the procedure run of DT-098 checks that its record exists. Until the key is available both folders hold a README that says the run has not been made.

Readers. The policy marker of A4 is a durable record; its reader is the policy itself after a restart, which the second kill in the test exercises. The records of A3 and A5 are read by DT-071 (the stated exposure) and DT-098.

Mutation for A1: let the provider call the SDK's own client; the run test goes red with no ledger rows.

Mutation for A2: set a default client at import; the architecture test goes red.

Mutation for A4: remove the once-only marker; the policy test goes red with a third attempt. Second mutation: wait for the ledger listing window before treating the attempt as unknown; the test goes red on its deadline.

## Must not

Let an SDK run reach the provider by any path other than the gateway. Add a retry inside the model provider. Repeat a call with an unknown outcome outside the policy. Run A3 or A5 in CI or without the spend switch. Log prompt text or the key in the evidence files.

## Out of scope

The gateway's classification, pricing and cap (DT-022). The agent, its tools and its stored turns (DT-080). Chat (DT-081). The fenced-write function and its proofs on a test handler (DT-021, DT-057). Declaring the stages `improve` and `chat` (DT-080, DT-081). The on-call view (DT-063).

## Open questions

- Policy for a call with an unknown outcome. Default: one retry as a new attempt, bounded by the per-document budget cap, with the abandoned attempt listed in the on-call view. A live run that shows the provider honours the idempotency key would allow resending with the same key in place of a new paid attempt.
- Whether the provider honours the idempotency key. Default: until the live run exists, assume it does not, and state the exposure in DECISIONS.md as one repeated call per unknown outcome, bounded by the cap.
- Which model the smoke run uses. Default: the configured default model with the smallest prompt that still triggers a tool call, to keep the run under one cent.
