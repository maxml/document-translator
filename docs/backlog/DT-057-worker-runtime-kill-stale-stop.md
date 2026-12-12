---
id: DT-057
title: Keep work safe across killed, stale and stopped workers
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-021, DT-095]
owns: [apps/worker/src/runtime/**, compose/worker.yml, packages/queue/src/liveness/**, packages/shared-types/src/errors/runtime.ts, packages/shared-types/src/errors/runtime.messages.json, tools/arch/fenced-writes.mjs, docs/decisions/DT-057.md, docs/decisions/DT-057-outage.md, docs/prompts/DT-057.md]
must_not_touch: [packages/ledger/**]
---
## Goal

An item held by a worker that is killed comes back within a stated number of seconds. A worker that is alive keeps its item up to the handler deadline of its kind. A worker that lost its item cannot finish it. Restarts cost no retry attempts, and an item that can never be finished ends dead with a reason a client can read.

## Context

The brief: "during review we kill and restart your containers mid-translation. Nothing should hang forever, and nothing should be silently lost or corrupted".

The stale worker. A worker paused past the expiry may wake up after another worker took its item and has either completed it or is still running it. It writes under its own attempt number, so no unique key stops it in either variant: without a fence it commits a second success `settled` for one logical call, overwrites a stored turn, or completes the other worker's attempt. It can wake up anywhere in its handler, so a guard around completion alone leaves every earlier write open.

The invariant: no write of a handler's result commits unless that handler still holds its queue item at the attempt it fetched. `fencedWrite` of the queue package (DT-021 A5) enforces it, because the stores and completion accept only the `FencedTx` it constructs. This ticket proves it with real paused processes and keeps handler packages from writing any other way.

The rule is one sentence and needs no list of tables: handler code gets a writing transaction only from `fencedWrite`, so every row a handler writes, in a table of today or of a later ticket, is inside the fence. A stored output object is no row: it is written under a key that contains the attempt and is visible only through the fenced row that names the key (DT-024 A7).

The named exceptions, each with its reason and its own guard:

| Write | Reason | Guard |
|---|---|---|
| Memo claim and release | a claim is taken before any result exists | lease, holder and claim id (DT-029 A6) |
| Run rows closed by a start-up or periodic reaper or by a run deadline | the closer holds no item and the attempt is gone | conditional update on token, recorded attempt and state (DT-059 A3) |
| Upload rows in `receiving`, and their reaper | the API process holds no queue item | lease and conditional move (DT-050 A1, DT-067 A1) |
| Delivery and failure counts on a unit row | the runtime writes them, and they describe deliveries | increment conditional on the item id and retry count it counts |
| A job failed by the job deadline reaper | the reaper holds no item | the transition function of DT-020, which refuses a job already in a terminal state (DT-020 A3) |

Nothing else is outside, and A8 holds this one list.

The fence has three parts: L, the lock on the queue's row for the item; C, the check of the state active and the fetched retry count, which produces `stale_attempt`; and K, the attempt form of the library's complete with exactly one affected row, which reports a stale attempt as zero rows and raises nothing, so the count has to be read. A write in the middle of a handler has only L and C. Under L, C and K test the same row version at completion, so K cannot be pinned by removing it alone.

Liveness. An item must not be handed to a second worker while the first is alive, or a long PDF run would start twice. The worker keeps its claim alive while its handler runs, by a heartbeat or a lease extension per ADR 0004, decided by the run in `tools/probes/queue-heartbeat/` (DT-002).

Attempts. The queue library counts every expiry and release as a retry. Here a failure is counted only when a handler reports one, and a larger cap on deliveries ends an item that takes its process down every time.

Deadlines. Every deadline, lease and ceiling lives in the deadlines module of DT-095, with `assertDeadlines`, the function that checks the relations between them. This ticket is where the check runs for real: the worker and the API call it with the kinds the registry holds before they accept work. This runtime uses the queue expiry, the supervision interval and the heartbeat interval (60, 5 and 15 seconds as shipped), the stop grace period (30) and the handler deadline of each kind.

This runtime enforces both kinds of deadline. Each handler runs under the handler deadline of its kind (DT-095): at the deadline the runtime cancels the handler through its signal, and a handler that has not returned within the stop grace period takes its worker process down, so the heartbeat stops and the item expires. Either way a failure `handler_deadline_exceeded` is recorded and counts towards the failure maximum of A4, so a handler stuck with a live heartbeat cannot hold its item forever. Every job has a job deadline, stored on the job row when the job is accepted. A reaper in the worker looks on the supervision interval for jobs that are past it and not terminal, and fails each through the transition function of DT-020 with `job_deadline_exceeded`; its remaining items complete without work (DT-021 A7). Cancelling a handler that still runs for it is cooperative, since that handler may be in another process: the reaper only fails the job. The heartbeat of each held item reads the state of its job, and for a terminal job the runtime completes the item without work and raises the handler's signal. From then on the fence refuses that handler's next write with `stale_attempt`, and the calls that can wait (the engine, the provider, a PDF run) end on the signal their adapters take (DT-028, DT-022, DT-059). A write the handler commits before that heartbeat changes no job state, because the transition function refuses a move out of a terminal state. Both codes are in this ticket's catalogue file, `packages/shared-types/src/errors/runtime.ts`.

The worker's compose fragment declares the label `health.probe: check:worker` (the grammar of DT-001 A6) and a container `healthcheck` of its own. The readiness check `worker` behind that name is registered by DT-063 A7 when it lands.

Timeouts of the database are no failures of the work. `fenced_write_timeout` and `connection_wait_timeout` (DT-020 A4) are a delivery to repeat: the item is released, fetched again after a backoff, and no failure is counted, exactly as after a kill. The delivery cap of A5 still ends an item whose transaction never fits.

## Acceptance

A1. When a worker process is killed with SIGKILL while it holds an item, the system shall hand the same item to another worker within the configured expiry plus one supervision interval, both set explicitly in seconds in the queue config slice. → test: apps/worker/src/runtime/kill.int.spec.ts::an item held by a killed worker is fetched again within the stated bound

A2. If a worker that was paused resumes after another worker took its item, whether the other worker has completed the item or has fetched it and is still running, and whether the paused worker resumes before a `settled` write, between two stored turns, between two stored blocks or before completion, then the system shall refuse the stale worker's write with `stale_attempt` naming both attempts, commit none of it, and leave the other worker's attempt, its ledger rows and its stored turns and blocks unchanged, so that the logical call ends with one `settled` success. → test: apps/worker/src/runtime/stale-worker.int.spec.ts::a paused worker is refused at each of three points of a handler in both variants and the other worker's result stands

A3. While a handler is running within its handler deadline, the system shall keep its item from being delivered to another worker, for a handler that runs for three times the configured expiry; if a handler is still running at its handler deadline, then the system shall cancel it, end the worker process when it has not returned within the stop grace period, and record a failure with the reason `handler_deadline_exceeded`; and the system shall expose one item reader that answers, for an item id, its state, its active attempt and whether a live delivery holds it, true while the heartbeat of its holder is fresh and false within the expiry after the holder was killed. → test: apps/worker/src/runtime/liveness.int.spec.ts::a handler alive for three times the expiry is delivered once and the item reader follows its holder and names the active attempt after a re-delivery, and apps/worker/src/runtime/handler-deadline.int.spec.ts::a handler that honours the signal and one that ignores it while its heartbeat stays fresh are both ended at the deadline with handler_deadline_exceeded counted as a failure, and the unit ends dead at the failure maximum

A4. When an item is delivered again because its worker was killed, its claim expired, its worker was stopped, or its handler ended with `fenced_write_timeout` or `connection_wait_timeout`, the system shall count a delivery and no failure, so that a unit delivered five times through kills with no failure reported by a handler still completes; if a handler reports failure more times than the configured maximum, then the system shall mark the unit dead and, through the transition function of DT-020, the job `failed` with an `error_code` and a reason, with backoff between the attempts made, and the status query shall return that reason after a restart. → test: apps/worker/src/runtime/attempts.int.spec.ts::five kills and two database timeouts cost no attempt and a unit that keeps failing ends dead with a reason the status query returns

A5. If an item has been delivered more times than the configured delivery cap without completing, then the system shall mark the unit dead with the reason `delivery_limit` and the job `failed`; and if a job is past the job deadline stored on its row and is not in a terminal state, then the system shall fail it within one supervision interval through the transition function of DT-020 with the error code `job_deadline_exceeded`, whatever its items are doing, an item of that job delivered afterwards shall complete without work, and a handler of that job that is still running, in any worker process, shall have its item completed without work and its signal raised within one heartbeat interval, after which its writes are refused with `stale_attempt`. → test: apps/worker/src/runtime/attempts.int.spec.ts::a handler that kills its process every time ends dead at the delivery cap, and apps/worker/src/runtime/job-deadline.int.spec.ts::a job whose only item is held by a live handler in a second worker process is failed with job_deadline_exceeded once its deadline passes, that handler sees its signal within one heartbeat interval and its next write is refused with nothing committed, the status query returns the code after a restart, a job that finished in time is left alone, and a job accepted before the table was changed is judged by the deadline stored on its row

A6. When the worker or the API starts, before it accepts work, the system shall call `assertDeadlines` of the deadlines module (DT-095 A2) with every kind the registry holds, for a 3-page document and for a document of the page ceiling, and shall pass on the shipped values; if a relation is violated or a registered kind has no handler deadline, then the worker and the API shall refuse to start with a message that names both values of the violated relation. → test: apps/worker/src/runtime/deadlines.int.spec.ts::both processes start on the shipped values, and each refuses to start with both values named when one base value is overridden to break a relation and when a kind is registered without a handler deadline

A7. When the worker receives SIGTERM, the system shall stop fetching, finish or release the item in hand within the stop grace period set in `compose/worker.yml`, and a released item shall be fetched again without waiting for the expiry and without a failure counted. → test: apps/worker/src/runtime/shutdown.int.spec.ts::sigterm releases the item in hand and the next fetch gets it at once; and `node tools/submodules/compose-check.mjs` exits 0 with `compose/worker.yml` declaring its `healthcheck` and the label `health.probe: check:worker`

A8. The system shall keep in `tools/arch/fenced-writes.mjs` the exceptions of Context with their reasons and guards; a write or a completion made by handler code through anything other than a `FencedTx`, whatever table it writes, an import of the test-only `FencedTx` constructor from a file that is no test, and a duration read from the environment outside the deadlines module shall each fail the check with the file named, and the listed exceptions shall pass. → command: `node tools/arch/fenced-writes.mjs` exits 0 on the tree, prints the exceptions, and exits non-zero on each fixture under `tools/arch/fixtures/unfenced-write/`

## Test plan

Integration tests run against a real PostgreSQL with the real queue library, on Jest (ADR 0014). Workers are child processes. Each test records the pid and the start time of every child it spawns and signals only a pid whose start time still matches.

A1 asserts a bound computed from the two config values.

A2 uses a test handler built from the real stores on the DT-018 ledger schema: three model calls through a fake provider with a turn stored after each, then two blocks, then completion. The stale worker is paused with SIGSTOP and resumed with SIGCONT after the expiry. The matrix is the three resume points by the two variants, six cases. A seventh, interleaved, case has the stale worker enter `fencedWrite` before the expiry and reach its write after it. Each case asserts: the stale write fails with `stale_attempt`, and the error and the log line carry both attempt numbers; no row of the stale attempt is committed; the logical call has exactly one `settled` success, written by the other worker, whose turn and output stand; and in the second variant the item is still active at the other worker's attempt, whose settle and completion then commit. The fake provider returns a different text per attempt.

DT-002 A6 runs the probe `tools/probes/stale-worker/` again with the table below, and each row must be seen in the stated colour before this ticket is done.

Mutation for A2, C and K removed with L kept: variants 1 and 2 go red on the property, with a second `settled` success for one logical call or the item completed by the stale worker.

Mutation for A2, L and K removed: the interleaved case goes red on the property, with the stale worker's `settled` committed while the item is active at the other worker's attempt.

Mutation for A2, C removed alone: every mid-handler case goes red on the property, because C is the only check there and the stale turn and `settled` commit; the completion cases go red on the output, because the refusal no longer carries `stale_attempt` with both attempts.

Mutation for A2, L removed alone: the interleaved case goes red on liveness, asserted as a delivery count of 1 and one provider call: a write that began before the expiry is not redone by another worker.

Mutation for A2, K removed alone (the bare-id complete, or the affected-row count not read): the suite stays green, and the test file and record 0004 say so; the first two rows pin K together with C and with L.

A6 starts the real worker and the real API as child processes. The relations are tested in DT-095; here the cases are that the check is called, with the registry's kinds, before the first fetch and the first request.

A8 has one fixture per way of failing: a turn row written with a plain transaction; a job event appended outside a `FencedTx`; a write to a table no ticket has named yet, made with a plain transaction; a production file that imports the test-only constructor; a duration read from the environment. A sixth fixture holds one write of each listed exception and one fenced write to an unnamed table, and passes.

Mutation for A8: write a turn row from the fixture handler with a plain transaction; the check goes red and names the file. Second mutation: delete the memo claim from the exception list; the check goes red on the memo package.

A4 is the reader test for the dead state and the two counters: the reason is read through the status query of DT-020 after the pool is reopened.

Mutation for A1: remove the explicit supervision interval so the library default applies; the kill test goes red on the time bound.

Mutation for A3: remove the heartbeat; the liveness test goes red with a second delivery. Second mutation: cancel through the signal only and never end the process; the handler that ignores the signal holds its item past the deadline and the handler-deadline test goes red.

Mutation for A5, the job deadline: let the reaper skip a job that has an active item; the job-deadline test goes red, because the job with a live handler is never failed. Second mutation: read the job deadline from the module at reaping time; the case with a changed table goes red. Third mutation: let the heartbeat ignore the job's state; the live handler's write after the failure commits and the test goes red.

Mutation for A4: count a failure on every delivery; the five-kills test goes red with the unit dead.

Mutation for A4, limit: remove the maximum failure count; the failing-unit test goes red on its deadline.

Mutation for A5: remove the delivery cap; the crashing-handler test goes red on its deadline.

Mutation for A6: remove the call from the API's start-up; the start test goes red because the API serves a request on a broken table. Second mutation: call it with an empty list of kinds; red on the kind without a handler deadline.

Second mutation for A4: count a failure for `fenced_write_timeout`; the test goes red with the unit dead after three timeouts.

Mutation for A7: exit on SIGTERM without releasing; the shutdown test goes red on the wait for the expiry.

## Must not

Let a handler write a row or complete an item outside `fencedWrite`. Keep a list of fenced tables. State that a unique key stops a stale worker. Trust the complete call without reading its row count. Compare two deadlines outside `assertDeadlines`, or give a package a default duration. Edit the deadlines module (DT-095). Stop a process found by name or by search: a test or script stops only a process whose pid and start time it recorded at its start. Count a kill, an expiry or a stop as a failure. Retry or re-deliver without a limit. Leave the supervision interval, the expiry or the liveness interval at a library default.

## Out of scope

The queue package, the registry of item kinds and `fencedWrite` itself (DT-021). The ledger and the stage policies (DT-018), and applying a policy to an attempt left `reserved` alone (DT-024, DT-068). The paused-worker cases on the real agent and the real bridge (DT-068 A6, DT-038 A8). The deadlines module, its tables and its relations (DT-095). Child processes and their reaping (DT-059, DT-054). The compose-level kill tests (DT-047, DT-073).

## Open questions

- The two caps. Default: 3 failures and 20 deliveries; the durations are the table of DT-095.
- A write made after the expiry moved an item to `retry` and before another worker fetched it. Default: refused, by the fenced write and by the attempt form of complete alike, since an item in `retry` is active for neither. DT-002 A6 confirms the complete half, and the load test counts such refusals (DT-061 A4).
- Not exercised by any run: a connection lost during COMMIT. Default: the next delivery finds a `settled` success and completes without work, or a `reserved` attempt alone and applies the stage policy.
