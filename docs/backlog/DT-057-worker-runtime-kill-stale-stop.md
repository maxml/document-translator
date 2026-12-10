---
id: DT-057
title: Keep work safe across killed, stale and stopped workers
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-021]
owns: [apps/worker/src/runtime/**, compose/worker.yml, packages/queue/src/liveness/**, packages/config/src/slices/deadlines.ts, tools/arch/fenced-writes.mjs, docs/decisions/DT-057.md, docs/prompts/DT-057.md]
must_not_touch: [packages/ledger/**]
---
## Goal

An item held by a worker that is killed comes back within a stated number of seconds. A worker that is alive keeps its item however long the work takes. A worker that lost its item cannot finish it. Restarts cost no retry attempts, and an item that can never be finished ends dead with a reason a client can read.

## Context

The brief: "during review we kill and restart your containers mid-translation. Nothing should hang forever, and nothing should be silently lost or corrupted".

The stale worker. A worker paused past the expiry may wake up after another worker took its item and has either completed it or is still running it. It writes under its own attempt number, so no unique key stops it in either variant: without a fence it commits a second success `settled` for one logical call, overwrites a stored turn, or completes the other worker's attempt. It can wake up anywhere in its handler, so a guard around completion alone leaves every earlier write open.

The invariant: no write of a handler's result commits unless that handler still holds its queue item at the attempt it fetched. `fencedWrite` of the queue package (DT-021 A5) enforces it, because the stores and completion accept only the `FencedTx` it constructs. This ticket proves it with real paused processes and keeps handler packages from writing any other way.

Inside the fence: ledger events; agent and chat turns; bridged blocks with their block claim; memo entries (`store`); unit results; job events written by handlers, progress included; the verdict, state and audit rows of `inspect-upload`; stored transcripts; run rows written by a handler; and completion. A stored output object is no row: it is written under a key that contains the attempt and is visible only through the fenced row that names the key (DT-024 A7).

Outside the fence, deliberately, each with its reason and its own guard:

| Write | Reason | Guard |
|---|---|---|
| Memo claim and release | a claim is taken before any result exists | lease, holder and claim id (DT-029 A6) |
| Run rows closed by a start-up or periodic reaper or by a run deadline | the closer holds no item and the attempt is gone | conditional update on token, recorded attempt and state (DT-059 A3) |
| Upload rows in `receiving`, and their reaper | the API process holds no queue item | lease and conditional move (DT-050 A1, DT-067 A1) |
| Delivery and failure counts on a unit row | the runtime writes them, and they describe deliveries | increment conditional on the item id and retry count it counts |

Counters kept in memory are no durable state. Nothing else is outside, and A8 holds both lists.

The fence has three parts: L, the lock on the queue's row for the item; C, the check of the state active and the fetched retry count, which produces `stale_attempt`; and K, the attempt form of the library's complete with exactly one affected row, which reports a stale attempt as zero rows and raises nothing, so the count has to be read. A write in the middle of a handler has only L and C. Under L, C and K test the same row version at completion, so K cannot be pinned by removing it alone, and the mutation table says so.

Liveness. An item must not be handed to a second worker while the first is alive, or a long PDF run would start twice. The worker keeps its claim alive while its handler runs, by a heartbeat or a lease extension per ADR 0004, decided by the run in `tools/probes/queue-heartbeat/` (DT-002).

Attempts. The queue library counts every expiry and release as a retry. Here a failure is counted only when a handler reports one, and a larger cap on deliveries ends an item that takes its process down every time.

Deadlines. Every deadline and lease lives in one module, `packages/config/src/slices/deadlines.ts`. Packages take their value as an argument and read no duration from the environment. `assertDeadlines` checks every relation, and the worker and the API call it before they accept work. Base values are set; derived values are computed from them by the module and cannot be set.

Base values as shipped, in seconds. A value with no source named is chosen here.

| Value | Default |
|---|---|
| Queue expiry, supervision interval, heartbeat interval | 60, 5, 15 |
| Stop grace period, run reaper interval | 30, 30 |
| Engine timeout, retries, backoff (DT-028) | 30, 1, 5 |
| Memo claim lease | 75 |
| Provider timeout, retries, backoff (DT-022) | 60, 1, 5 |
| Turn cap per block (DT-080), flagged blocks improved per unit | 6, 4 |
| PDF engine translator timeout (the engine's stated maximum; DT-030 A8 reads it back) | 300 |
| Bridge margin | 20 |
| PDF start-up, per-page and verification allowance (the probe took about 10 a page) | 360, 15, 60 |
| Job overhead allowance | 300 |
| Page cap, in pages (passed in from the limits slice, DT-054) | 400 |
| Job deadline of a job that is no PDF | 3600 |
| Handler deadlines of `prepare`, `finalize`, `inspect-upload`, `transcript-fetch`, `chat-turn` | 120, 120, 180, 120, 300 |
| Sandbox deadline, scanner deadline | 30, 60 |
| Transcript fetch timeout, retries, backoff (DT-032) | 45, 1, 5 |
| Header deadline, body deadline, connection check (DT-055) | 10, 300, 1 |
| Upload receive lease, renew interval, reaper interval (DT-050, DT-067) | 60, 20, 30 |

Derived values, with the result for the shipped base values:

| Value | Rule | Result |
|---|---|---|
| Engine call | timeout times attempts, plus the backoff | 65 |
| Model call | provider timeout times attempts, plus the backoff | 125 |
| Bridge deadline | translator timeout less the bridge margin | 280 |
| Bridge improvement budget | bridge deadline less the claim lease, less the engine call | 140 |
| Handler deadline of `unit` | claim lease, plus engine call, plus flagged blocks times turn cap times model call, plus 60 | 3200 |
| PDF run deadline for p pages | start-up allowance plus p times the per-page allowance; refused above the page cap | 405 for 3 pages, 3360 for 200, 6360 for 400 |
| Handler deadline of `pdf-run` for p pages | run deadline plus the verification allowance | 465, 3420, 6420 |
| Job deadline of a PDF of p pages | twice the `pdf-run` handler deadline plus the job overhead allowance | 1230, 7140, 13140 |

The job deadline of a PDF holds one restart from the start at any moment (DT-065 A5). The `pdf-run` handler deadline is a function of the page count on the item; every other kind has a fixed one.

`assertDeadlines` checks: two heartbeats plus the supervision interval fit in the expiry; the run reaper interval is no longer than the expiry; the engine call is shorter than the claim lease; the improvement budget plus the claim lease plus the engine call is no longer than the bridge deadline, which is shorter than the translator timeout; one model call fits in the improvement budget; the translator timeout is shorter than the PDF start-up allowance; for one page and for the page cap, the run deadline is shorter than the `pdf-run` handler deadline, which is shorter than the job deadline; the `unit` handler deadline is no longer than the job deadline of a job that is no PDF; sandbox plus scanner deadline is shorter than the `inspect-upload` handler deadline; the transcript fetch with its retry is shorter than its handler deadline; one model call fits in the `chat-turn` handler deadline; the header deadline is shorter than the body deadline; two upload renewals fit in the receive lease, and the upload reaper interval is no longer than it; every registered kind has a handler deadline. Unrelated on purpose: the body deadline and the upload lease, which is renewed while bytes arrive, and the claim lease and the queue expiry, since a live handler keeps its item through the heartbeat.

## Acceptance

A1. When a worker process is killed with SIGKILL while it holds an item, the system shall hand the same item to another worker within the configured expiry plus one supervision interval, both set explicitly in seconds in the queue config slice. → test: apps/worker/src/runtime/kill.int.spec.ts::an item held by a killed worker is fetched again within the stated bound

A2. If a worker that was paused resumes after another worker took its item, whether the other worker has completed the item or has fetched it and is still running, and whether the paused worker resumes before a `settled` write, between two stored turns, between two stored blocks or before completion, then the system shall refuse the stale worker's write with `stale_attempt` naming both attempts, commit none of it, and leave the other worker's attempt, its ledger rows and its stored turns and blocks unchanged, so that the logical call ends with one `settled` success. → test: apps/worker/src/runtime/stale-worker.int.spec.ts::a paused worker is refused at each of three points of a handler in both variants and the other worker's result stands

A3. While a handler is running, the system shall keep its item from being delivered to another worker, for a handler that runs for three times the configured expiry, and shall expose one item reader that answers, for an item id, its state, its active attempt and whether a live delivery holds it, true while the heartbeat of its holder is fresh and false within the expiry after the holder was killed. → test: apps/worker/src/runtime/liveness.int.spec.ts::a handler alive for three times the expiry is delivered once and the item reader follows its holder and names the active attempt after a re-delivery

A4. When an item is delivered again because its worker was killed, its claim expired or its worker was stopped, the system shall count a delivery and no failure, so that a unit delivered five times through kills with no failure reported by a handler still completes; if a handler reports failure more times than the configured maximum, then the system shall mark the unit dead and, through the transition function of DT-020, the job `failed` with an `error_code` and a reason, with backoff between the attempts made, and the status query shall return that reason after a restart. → test: apps/worker/src/runtime/attempts.int.spec.ts::five kills cost no attempt and a unit that keeps failing ends dead with a reason the status query returns

A5. If an item has been delivered more times than the configured delivery cap without completing, then the system shall mark the unit dead with the reason `delivery_limit` and the job `failed`. → test: apps/worker/src/runtime/attempts.int.spec.ts::a handler that kills its process every time ends dead at the delivery cap

A6. The system shall hold every deadline and lease in `packages/config/src/slices/deadlines.ts`, ship exactly the base values of the table in Context, compute the derived values from them by the stated rules, and pass `assertDeadlines` on those values for a 3-page document and for a document of the page cap; and if any relation listed in Context is violated, a derived value is set by hand, or a registered kind has no handler deadline, then the worker and the API shall refuse to start with a message that names both values of the violated relation. → test: apps/worker/src/runtime/deadlines.spec.ts::the shipped table passes for 3 pages and for the page cap with the derived results of the table, and each relation, violated alone, is refused with both values named

A7. When the worker receives SIGTERM, the system shall stop fetching, finish or release the item in hand within the stop grace period set in `compose/worker.yml`, and a released item shall be fetched again without waiting for the expiry and without a failure counted. → test: apps/worker/src/runtime/shutdown.int.spec.ts::sigterm releases the item in hand and the next fetch gets it at once

A8. The system shall keep in `tools/arch/fenced-writes.mjs` the two lists of Context, the writes inside the fence and the exceptions with their reasons and guards; a fenced write or a completion through anything other than a `FencedTx`, a write that is on neither list, an import of the test-only `FencedTx` constructor from a file that is no test, and a duration read from the environment outside the deadlines module shall each fail the check with the file named, and the listed exceptions shall pass. → command: `node tools/arch/fenced-writes.mjs` exits 0 on the tree, prints both lists, and exits non-zero on each fixture under `tools/arch/fixtures/unfenced-write/`

## Test plan

Integration tests run against a real PostgreSQL with the real queue library, started by Vitest (ADR 0014). Workers are child processes. Each test records the pid and the start time of every child it spawns and signals only a pid whose start time still matches. The external call is a counter in a test handler, so a repeated call is a count of two.

A1 asserts a bound computed from the two config values.

A2 uses a test handler built from the real stores on the DT-018 ledger schema: three model calls through a fake provider with a turn stored after each, then two blocks, then completion. The stale worker is paused with SIGSTOP and resumed with SIGCONT after the expiry. The matrix is the three resume points by the two variants, six cases. A seventh, interleaved, case has the stale worker enter `fencedWrite` before the expiry and reach its write after it. Each case asserts: the stale write fails with `stale_attempt`, and the error and the log line carry both attempt numbers; no row of the stale attempt is committed; the logical call has exactly one `settled` success, written by the other worker, whose turn and output stand; and in the second variant the item is still active at the other worker's attempt, whose settle and completion then commit. The fake provider returns a different text per attempt, so an overwritten turn is visible.

The earlier run in `tools/probes/stale-worker/` is evidence for neither the DT-018 schema nor the single parts. DT-002 A6 runs it again with the table below, and each row must be seen in the stated colour before this ticket is done.

Mutation for A2, C and K removed with L kept: variants 1 and 2 go red on the property, with a second `settled` success for one logical call or the item completed by the stale worker.

Mutation for A2, L and K removed: the interleaved case goes red on the property, with the stale worker's `settled` committed while the item is active at the other worker's attempt.

Mutation for A2, C removed alone: every mid-handler case goes red on the property, because C is the only check there and the stale turn and `settled` commit; the completion cases go red on the output, because the refusal no longer carries `stale_attempt` with both attempts.

Mutation for A2, L removed alone: the interleaved case goes red on liveness, asserted as a delivery count of 1 and one provider call: a write that began before the expiry is not redone by another worker.

Mutation for A2, K removed alone (the bare-id complete, or the affected-row count not read): the suite stays green, and the test file and record 0004 say so. K is a second fence under the lock, kept because the library reports a stale attempt as zero rows and raises nothing; the first two rows pin it together with C and with L.

A6 first compares the shipped module with a literal copy of the two tables written in the test, every base value and every derived result for 3, 200 and 400 pages. It then calls `assertDeadlines` for a 3-page and a 400-page document with nothing overridden, and asserts that the run deadline of 401 pages is refused. Then one case per relation changes one base value so that exactly that relation fails and asserts the refusal with both values named; a relation added without a case fails a count assertion.

A8 has one fixture per way of failing: a turn row written with a plain transaction; a job event appended outside a `FencedTx`; a write to a table on neither list; a production file that imports the test-only constructor; a duration read from the environment. A sixth fixture holds one write of each listed exception and passes.

Mutation for A8: write a turn row from the fixture handler with a plain transaction; the check goes red and names the file. Second mutation: delete the memo claim from the exception list; the check goes red on the memo package.

A4 is the reader test for the dead state and the two counters: the reason is read through the status query of DT-020 after the pool is reopened.

Mutation for A1: remove the explicit supervision interval so the library default applies; the kill test goes red on the time bound.

Mutation for A3: remove the heartbeat; the liveness test goes red with a second delivery.

Mutation for A4: count a failure on every delivery; the five-kills test goes red with the unit dead.

Mutation for A4, limit: remove the maximum failure count; the failing-unit test goes red on its deadline.

Mutation for A5: remove the delivery cap; the crashing-handler test goes red on its deadline.

Mutation for A6: drop the relation between the claim lease and the engine call; the deadlines test goes red on its case. Second mutation: set the default claim lease below the engine call; red on the shipped defaults. Third mutation: compute the improvement budget as the turn cap times the model call; red on the shipped defaults, because 750 seconds do not fit under the bridge deadline.

Mutation for A7: exit on SIGTERM without releasing; the shutdown test goes red on the wait for the expiry.

## Must not

Let a handler write a fenced row or complete an item outside `fencedWrite`. Add a table that is on neither list. State that a unique key stops a stale worker. Trust the complete call without reading its row count. Compare two deadlines outside `assertDeadlines`, or give a package a default duration. Stop a process found by name or by search: a test or script stops only a process whose pid and start time it recorded at its start. Count a kill, an expiry or a stop as a failure. Retry or re-deliver without a limit. Leave the supervision interval, the expiry or the liveness interval at a library default.

## Out of scope

The queue package, the registry of item kinds and `fencedWrite` itself (DT-021). The ledger and the stage policies (DT-018), and applying a policy to an attempt left `reserved` alone (DT-024, DT-068). The paused-worker cases on the real agent and the real bridge (DT-068 A6, DT-038 A8). Child processes and their reaping (DT-059, DT-054). The compose-level kill tests (DT-047, DT-073).

## Open questions

- The shipped values. Default: the table in Context, with 3 failures and 20 deliveries as the two caps. Two base values have no measurement of ours behind them: the translator timeout, read back by DT-030 A8, where a smaller observed maximum lowers the bridge deadline and the improvement budget through their rules, and the per-page allowance, which DT-061 A4 replaces.
- A write made after the expiry moved an item to `retry` and before another worker fetched it. Default: refused, by the fenced write and by the attempt form of complete alike, since an item in `retry` is active for neither. DT-002 A6 confirms the complete half, and the load test counts such refusals (DT-061 A4).
- Not exercised by any run: a connection lost during COMMIT, a worker resumed after its item reached the failure limit, and more than two workers racing for one item. Default: after a lost COMMIT the next delivery finds a `settled` success and completes without work, or a `reserved` attempt alone and applies the stage policy; the other two are added as cases of A2, whose three checks do not depend on the number of workers.
