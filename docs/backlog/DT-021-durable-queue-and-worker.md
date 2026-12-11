---
id: DT-021
title: Put work on a durable queue in the caller's transaction
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-018, DT-007, DT-095]
owns: [packages/queue/**, apps/worker/src/main.ts, packages/config/src/slices/queue.ts, tools/gen/barrels.config.worker.json, packages/db/prisma/migrations/*_queue/**, packages/shared-types/src/errors/queue.ts, packages/shared-types/src/errors/queue.messages.json, docs/decisions/DT-021.md, docs/prompts/DT-021.md]
must_not_touch: [packages/ledger/**]
---
## Goal

The queue has a defined shape: what one item is, how items are created and completed together with the rows they belong to, and who finishes a document when its last unit is done. Every write a handler makes passes one function that checks the handler still holds its item.

## Context

The brief: "during review we kill and restart your containers mid-translation. Nothing should hang forever, and nothing should be silently lost or corrupted", and "a retried unit of work must not double-bill or corrupt output".

The queue is pg-boss on PostgreSQL. It is this project's own addition: the workspace was generated without a queue (DT-001), so this ticket adds the dependency and the stack has no Redis. ADR 0004 argues the choice against a hand-written table, a Redis queue, a broker and a workflow engine, and records the runs in `tools/probes/queue-transaction/`, made on Prisma 7.10.1: enqueue and completion join the caller's Prisma transaction through the queue library's own Prisma adapter, and an item held by a killed worker is fetched again after its expiry.

A Prisma interactive transaction ends itself after 5 seconds unless told otherwise, and in the run a 7 second transaction was rolled back with `P2028`. `fencedWrite` and every other transaction this package opens therefore pass the transaction timeout and the wait for a connection explicitly, both read from the deadlines module (DT-095), where the timeout is derived from the number of rows one fenced transaction may write. A transaction that passes its timeout is reported as `fenced_write_timeout` and a wait for a connection that passes its limit as `connection_wait_timeout`, both recognised by `transientDatabaseError` of the database package (DT-020 A4) and both distinct from `stale_attempt`. Neither is a failure of the work: the runtime delivers the item again without counting a failure (DT-057 A4).

No handler puts work that grows with the document into one transaction. `fencedWrite` takes the number of rows its caller is about to write and refuses a count above the configured rows per transaction with `fenced_batch_too_large` before it opens anything, so a handler that would write a whole document at once fails in its first test. A handler with more rows writes them in batches, each batch its own fenced transaction (DT-024 A1).

The lock on the queue's row is a raw `SELECT ... FOR UPDATE`, because the queue's tables are not in the Prisma schema. Its result has a declared row type with the two columns the fence reads, the state and the retry count, and both are checked at run time before they are compared (the rule of DT-020 for unmodelled tables).

This ticket owns the queue package. The behaviour of a running worker across kills, stale attempts and stops is DT-057, which builds on it.

The set of item kinds is a registry, and this package owns the registry and no list. A handler directory `apps/worker/src/<name>/` exports its kind from `handler.ts`, and the worker barrel registers it, so a ticket adds a kind by adding its directory and never edits this package. The kinds the backlog registers: `prepare`, `unit` and `finalize` (DT-024), `pdf-run` (DT-039), `transcript-fetch` (DT-032), `inspect-upload` (DT-050) and `chat-turn` (DT-081). A `prepare` item exists once per job: its handler parses the released file, splits it, stores the document, the blocks and the units, and enqueues one `unit` item per unit, in batches of a bounded number of rows, each batch one fenced transaction that holds the unit rows together with their items. A `unit` item is exactly one unit of work of one stage. A `finalize` item exists once per job. A PDF job has one `pdf-run` item, which is one engine run, followed by the same `finalize`. The registry, the keys of an item and the step from the last unit to `finalize` belong here.

The fenced write. A worker that was paused can wake up after another worker took its item, at any point of its handler: before a ledger write, between two agent turns, between two bridged strings, before completion. So the rule sits on the object every handler write has to pass through. A handler receives a `HeldAttempt` (the item id and the retry count it was fetched at). `fencedWrite(held, fn)` opens a transaction, locks the queue's row for the item, requires the state active and that retry count, and only then calls `fn` with a `FencedTx`; otherwise it fails with `stale_attempt`, naming the held attempt and the current one, and nothing commits. The ledger, the memo store, the result, block and turn stores, the append of a job event by a handler and the completion function accept only a `FencedTx` (DT-018 declares the type), so a write that skips the check does not compile. DT-057 lists every write that passes the fence and the few that are deliberately outside it, each with its own guard. Packages that take a `FencedTx` have to build one in their tests without a queue item, so this package exports a constructor for tests from a separate entry, `packages/queue/testing`, and the build check refuses that import in any file that is no test. The completion function also uses the attempt form of the library's complete, `complete(name, { id, retryCount })`, which in pg-boss 12.41.0 filters on `state = 'active' AND retry_count` (`dist/plans.js`, `completeJobsUpdate`; the bare-id form filters on the active state only), and requires exactly one affected row. The paused-worker proofs and the mutation table are DT-057 A2.

The step to `finalize` is part of completion. The completion function, in the transaction that completes a unit, locks the job row, counts the units of the job that are not finished, and when none is left and the document is marked `units_complete` enqueues `finalize` with a singleton key equal to the job id. No handler decides on its own that a document is done.

The transactional path is the only path. The queue library silently uses its own connection when the caller's transaction is not passed, so the package exposes one enqueue function and one completion function, and both require the transaction.

The queue delivers at least once, so an item can arrive when an earlier attempt of a logical call (DT-018) has a `reserved` event and no `settled` event. The right answer differs by the kind of call: an engine call is free and memoized, a model call costs money. The policy therefore belongs to the call stage and is declared with the stage in the ledger (DT-018 A2), so a handler that makes both kinds of call is covered call by call. This package has no policy of its own.

The application role cannot change the schema (DT-020), and the queue library creates and migrates its own schema when it starts. So the schema is installed as a plain SQL Prisma migration, generated from the library's own construction plan for the pinned version and applied by the migration step of DT-020 as the `migrator` role, and the runtime starts the library with schema migration switched off. A test compares the migration with the plan of the installed version, so a version bump without a new migration fails. The run in `tools/probes/data-access/` did not cover the privileges the application role needs on the queue schema, so this ticket tests them.

Worker handlers are discovered by a generated barrel: a handler is a directory `apps/worker/src/<name>/` whose `handler.ts` exports an item kind, a deadline and a handle function. The deadline is a value of the deadlines module (DT-095): a duration, or for a kind whose work grows with the document a function of the item's payload. The handle function receives the `HeldAttempt` and an abort signal, and passes the signal on to every call that can wait (the engine, the provider, a child run), because the runtime raises it when the handler deadline has passed (DT-057 A3) or the job has reached a terminal state (DT-057 A5). The first thing a handler does is read the state of its job: for a job in a terminal state it completes its item without work, which is how the items of a cancelled job and of a job failed by its deadline (DT-057 A5) leave the queue. A directory may also hold `startup.ts`, a hook that runs once before the worker fetches (convention from DT-007). `apps/worker/src/main.ts` runs every hook and registers every handler, and no later ticket edits it.

## Acceptance

A1. The system shall expose one enqueue function and one completion function as the only code that calls the queue library, both shall require the caller's open transaction, and a call to the queue library from any other file shall fail the build check; the package shall also export, from its entry `packages/queue/testing`, a constructor of `FencedTx` over a plain transaction for the tests of other packages, and an import of that entry from a file that is no test file shall fail the same check. → test: packages/queue/src/surface.spec.ts::the queue library is imported in one module, a send without a transaction does not compile, and a production file that imports the testing entry fails the check

A2. If the transaction that enqueues an item or completes a unit is rolled back, then the system shall leave no queued item, no `settled` ledger row and no changed unit state, and when it commits all of them shall be present together. → test: packages/queue/src/transaction.int.spec.ts::enqueue and completion commit or roll back with the caller's rows

A3. The system shall take its item kinds from the handlers the worker barrel registers and hold no list of its own: an enqueue of a kind that no handler registered shall be refused with `unknown_kind`, two handlers that export one kind shall stop the worker at start with both named, a `unit` item shall name exactly one unit and one stage, and when the same unit and stage are enqueued twice the system shall keep one item. → test: packages/queue/src/kinds.int.spec.ts::a fixture handler adds a kind with no edit to the package, an unregistered kind and a duplicate kind are refused, and a second enqueue of a unit is a no-op

A4. When a `unit` item is completed, the system shall let the caller enqueue the item of the next stage of that unit in the same transaction, shall count the job's unfinished `unit` items of every stage under the job row lock, and when that count reaches zero and the document row is marked `units_complete` (set by the last batch of `prepare`, DT-024 A1) shall enqueue one `finalize` item for the job in the same transaction, so that a unit whose improvement stage is still queued holds `finalize` back, and when the last two items are completed at the same time by two workers the system shall still enqueue exactly one. → test: packages/queue/src/finalize.int.spec.ts::two workers completing the last two units enqueue one finalize item

A5. If `fencedWrite` is called with a `HeldAttempt` whose item is no longer active at that retry count (completed, failed, waiting for retry, or fetched again at a higher count), then the system shall fail with `stale_attempt` naming the held attempt and the current one and commit nothing that `fn` wrote, and the completion function shall accept only a `FencedTx` and require exactly one row affected by the attempt form of the library's complete; `fencedWrite` shall open its Prisma transaction with the timeout and the connection wait of the deadlines module passed explicitly, shall refuse a declared row count above the configured rows per transaction with `fenced_batch_too_large` before it opens a transaction, and if `fn` runs past the timeout or no connection is free within the wait then the system shall commit nothing and fail with `fenced_write_timeout` or `connection_wait_timeout`. → test: packages/queue/src/fenced-write.int.spec.ts::a write under an attempt that is no longer held is refused in every state with both attempts named and nothing committed, a write slower than the library's default and faster than the configured timeout commits, a write past the timeout and a write that finds the pool empty past the wait fail by name with nothing committed, and a batch above the limit is refused before a transaction opens

A6. When the queue schema has been installed by the migration step as `migrator` from the plain SQL migration, the system shall start the worker and the API connected as `app` with the library's schema migration switched off, and they shall enqueue, fetch and complete an item while every DDL statement from `app` is refused; if the migration differs from the construction plan of the installed library version, then the test shall fail and name the version. → test: packages/queue/src/schema.int.spec.ts::the application role runs the queue on a schema the migrator installed, and the migration equals the plan of the installed version

A7. When a directory with `handler.ts` or `startup.ts` is added under `apps/worker/src/` and the barrel generator is run, the system shall register the handler and run the hook once before the first fetch, with no edit to `apps/worker/src/main.ts`, shall call the handle function with the `HeldAttempt` and an abort signal, shall complete without calling it the item of a job that is in a terminal state, and if a hook fails then the system shall stop the worker and name the hook. → test: packages/queue/src/discovery.int.spec.ts::a fixture handler and hook are picked up, the handler receives its held attempt and a signal, an item of a failed job is completed with the handler not called, and a failing hook stops the start

## Test plan

Integration tests run on Jest (ADR 0014) against a real PostgreSQL with the real queue library and the real Prisma client. The external call is a counter in a test handler.

A2 covers four outcomes: enqueue rolled back, enqueue committed, completion rolled back (the item stays active and no `settled` row exists), completion committed.

A4 also asserts the negative: completing a unit while another unit of the job is unfinished enqueues nothing, completing every unit written so far while the document is not yet marked `units_complete` enqueues nothing, and a rollback of the last completion leaves no `finalize` item.

A6 prepares the database with the migration step, then opens every connection of the test as `app`. It lists the privileges the role needed, and that list is what the migration grants.

A7 runs the generator against a temporary copy with one fixture directory, and `tools/gen/barrels.mjs --check` with `tools/gen/barrels.config.worker.json` fails when the generated file is out of date.

Mutation for A1: add a second file that calls the queue library's send directly; the surface test goes red. Second mutation: re-export the testing constructor from the package's main entry; the surface test goes red on the fixture production file that now obtains a `FencedTx` without `fencedWrite`.

Mutation for A2: call completion without passing the transaction; the rollback test goes red because the item is completed while the `settled` row is gone.

Mutation for A3: remove the singleton key of a unit item; the kinds test goes red with two items for one unit.

Mutation for A4: count the unfinished units without the lock on the job row; the two-worker test goes red with zero or two `finalize` items.

A5 moves the item between states with the library's own calls in one process (fetch, expire, fetch again, complete) and calls `fencedWrite` with the first attempt after each move; it asserts the error code, both attempt numbers in the error, and that a row `fn` inserted is absent. The cases with two real worker processes are DT-057 A2.

Mutation for A3, registry: hard-code the list of kinds in the package; the kinds test goes red because the fixture kind is refused.

Mutation for A5: compare only the state and not the retry count; the fenced-write test goes red in the case where the item was fetched again and is active at a higher count. Second mutation: open the transaction without the timeout argument; the case of a write that takes 6 seconds goes red, rolled back by the library's default of 5 seconds. Third mutation: remove the row count check; the batch case goes red because the transaction opens. Fourth mutation: read the lock query's result without the run-time check; the case with a fixture row that lacks the retry count goes red, compared as undefined.

Mutation for A6: let the runtime start the library with schema migration on; the schema test goes red on the refused DDL.

Mutation for A7: call the handler whatever the state of its job; the case of the failed job goes red on the handler's call count.

## Must not

Call the queue library outside `packages/queue`. Let a handler enqueue `finalize` itself. Keep a list of item kinds in this package. Export a way to obtain a `FencedTx` other than `fencedWrite` and the constructor of the testing entry. Import the testing entry from production code. Call the bare-id form of the library's complete. Widen the application role so the library can migrate its own schema. Catch a unique violation from the ledger and continue as if the reservation succeeded.

## Out of scope

The ledger itself and the stage declarations with their policies (DT-018). Re-delivery after a kill, the paused-worker proofs of the fenced write with real processes, liveness, failure counting and graceful stop (DT-057). The handlers and their kinds (DT-024, DT-039, DT-032, DT-050, DT-081). Applying the stage policies (DT-024, DT-068). The compose-level kill tests (DT-047, DT-073).

## Open questions

- The number of rows one fenced transaction may write. Default: the base value of the deadlines module, 200, from which the transaction timeout is derived; DT-061 A4 measures the slowest batch of a text file of the text file ceiling and corrects the per-row allowance.
- Whether a cancelled job removes its queued unit items. Default: the items stay, and the worker completes without work the item of a job in a terminal state (A7); removal is worth adding if cancelled jobs are common enough to fill the queue.
