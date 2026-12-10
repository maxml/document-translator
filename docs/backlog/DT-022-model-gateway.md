---
id: DT-022
title: Put the model provider behind a gateway with cost accounting
status: proposed
priority: P0
size: M
risk: high
epic: EP-04
depends_on: [DT-018, DT-021]
owns: [packages/llm/**, packages/config/src/slices/llm.ts, packages/shared-types/src/errors/provider.ts, packages/shared-types/src/errors/provider.messages.json, apps/worker/src/llm/startup.ts, docs/decisions/DT-022.md, docs/prompts/DT-022.md]
must_not_touch: [packages/ledger/**]
---
## Goal

Every call to the language model passes through one gateway that reserves it in the ledger, classifies its failure, records its tokens and cost, and stops before the document's cap is passed. Tests run on a fake and cannot reach the real provider.

## Context

The brief requires the real OpenAI API "behind an interface" with tests that "must not call it", names "provider 500" and "provider timeout" as failures to handle, and asks for a cost cap per document and a known cost per document. It also asks to treat the model as "a slow, expensive, occasionally wrong" dependency.

DECISIONS.md, "Machine translation does the translating, the LLM improves it": the language model improves text and powers chat. This gateway therefore serves the stages `improve` (DT-080) and `chat` (DT-081) and nothing else.

The ledger (DT-018) holds the events and enforces the cap inside the reservation. A model call is one attempt of a logical call (job, subject, stage): the gateway asks the ledger for the next attempt, and a retry is a new attempt with its own `reserved` row. This package is the only place where a provider client is constructed, and it owns the price table.

Two things build on this gateway in DT-068: the model provider that lets the Agents SDK run through it, and the policy for a call whose outcome is unknown.

The model id is configuration. Its default is chosen from the measurements of DT-060 and is not fixed here.

## Acceptance

A1. The system shall reach the provider only through the `ModelProvider` interface, which has a real adapter and a fake, and a test that opens a socket to a non-local host shall fail in the shared test setup. → test: packages/llm/src/network-guard.spec.ts::a test that connects to a remote host is failed by the setup

A2. If the provider answers 5xx or the connection drops, then the system shall classify the failure as `provider_unavailable`, settle that attempt with an error status and retry once as a new attempt in the gateway's single retry layer with the SDK's own retries set to zero; a timeout shall be `provider_timeout`, a quota answer shall be `provider_quota` with no retry, and an invalid request and refused content shall each have their own class with no retry. → test: packages/llm/src/classify.int.spec.ts::each provider failure maps to one class, one retry count and one ledger attempt per request

A3. When a model call is made, the system shall write `reserved` before the request and `settled` after it, each through `fencedWrite` under the `HeldAttempt` the caller passed, with token counts and a cost computed from the price table, and for stated prices and stated token counts the stored cost shall equal the hand-computed value. → test: packages/llm/src/accounting.int.spec.ts::stated prices and token counts give the stated cost

A4. If the next attempt would take the job past its cap, then the system shall refuse it with `budget_exceeded` before any request leaves the process, shown with stated prices, stated token counts and a stated cap. → test: packages/llm/src/accounting.int.spec.ts::the call that would pass the cap is refused before it is sent

A5. The system shall take the provider timeout and the retry count as arguments from the composition root, which reads them from the deadlines module, hold no default duration of its own, bound every request by that timeout, and refuse a call for a stage that is not declared with the policy `outcome-unknown`. → test: packages/llm/src/config.spec.ts::the gateway cannot be built without a timeout, a hung request ends at it, and a stage declared as resend is refused

A6. While no provider key is configured, the system shall start, report a named degraded check on readiness, and answer every gateway call with a typed `provider_not_configured` result that callers turn into a job finished on machine translation with a visible note. → test: packages/llm/src/no-key.spec.ts::without a key the gateway returns a typed result and readiness names the check

A7. If the caller aborts a model call through the abort signal it passed, as the PDF bridge does when its improvement budget ends (DT-038 A6), then the system shall cancel the request, make no retry, settle that attempt in a fenced write with the status `aborted` and an unknown cost, since the provider may have charged for it, and return a typed `aborted` result, so that an aborted call leaves no attempt with `reserved` alone while its worker lives. → test: packages/llm/src/abort.int.spec.ts::a call aborted while the fake provider stalls is cancelled, settled as aborted with an unknown cost and not retried

## Test plan

Unit tests use the fake provider with scripted answers: success with usage, 500, dropped connection, timeout, quota, refusal. Integration tests run against PostgreSQL with the real ledger package. The price table used in A3 and A4 is written in the test with invented round prices, so the arithmetic can be checked by reading it.

A2 asserts on the ledger as well as on the fake: a 500 followed by a success leaves attempt 1 reserved and settled with an error status and attempt 2 reserved and settled with success, and the ledger refuses nothing.

Reader for the price table and the settled usage: A3 reads the cost back through the DT-018 reader, the same path the cost report (DT-064) uses.

Mutation for A1: remove the network guard from the shared setup; the guard test goes red.

Mutation for A2: restore the SDK's default retry count; the classification test goes red on the number of requests the fake recorded. Second mutation: reuse the attempt number for the retry; the test goes red on the ledger's unique violation.

Mutation for A3: settle with the reserved estimate in place of the returned usage; the stated-cost test goes red.

Mutation for A4: check the cap after the request; the refusal test goes red because the fake records a request.

Mutation for A5: give the timeout a default inside the package; the configuration test goes red because the gateway is built without one. The relation between the provider timeout, its retries, the agent turn cap, the bridge improvement budget and the handler deadlines is checked once, by `assertDeadlines` (DT-057 A6), and this package makes no comparison of its own.

A3 has no stale-worker case of its own: the gateway cannot write without a `FencedTx`, and the paused-worker cases run in DT-057 A2 and, on the agent provider, in DT-068 A6. The tests of this package build their `FencedTx` with the constructor of `packages/queue/testing` (DT-021 A1), which is why the queue package is a dependency.

A7 reads the attempt back through the reader of DT-018: one `reserved`, one `settled` with the status `aborted`, cost unknown and counted as unknown in the job total, and one request at the fake. A worker killed between the abort and the settle leaves `reserved` alone, which is the outcome-unknown case of DT-068 and is not tested again here.

Mutation for A7: return on abort without settling; the abort test goes red on an attempt with `reserved` alone. Second mutation: settle the aborted attempt with a cost of zero; the test goes red on the job total, which must read unknown.

## Must not

Construct a provider client in any package other than this one. Add a second retry layer in a caller. Log prompt text, document text or the key. Treat an unknown price as zero. Catch a unique violation of the ledger to continue. Write a ledger row outside `fencedWrite`. Compare the provider timeout with another duration in this package.

## Out of scope

The Agents SDK model provider, the idempotency key and the outcome-unknown policy (DT-068). The agent loop and its tools (DT-080). Prompt content and fencing (DT-051). The ledger schema and the cap guard (DT-018). The on-call view itself (DT-063). The cost report (DT-064).

## Open questions

- Behaviour with no provider key. Default: the stack starts, readiness shows a degraded check, and jobs finish with machine translation only plus a visible note. A requirement that a missing key is a hard failure would turn A6 into a refusal to start.
- Value of the per-document cap. Default: a configuration value set from the cost report of DT-064, with a conservative placeholder until that run exists.
