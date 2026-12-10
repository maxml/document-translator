---
id: DT-020
title: Create the core data model for jobs, documents, units and job events
status: proposed
priority: P0
size: M
risk: low
epic: EP-02
depends_on: [DT-001]
owns: [packages/db/**, docs/decisions/DT-020.md, docs/prompts/DT-020.md]
must_not_touch: [packages/db/src/schema/ledger.*, packages/db/src/schema/memo.*]
---
## Goal

The core objects of the service exist as tables with their rules enforced by the database: a translation job, the document it works on, the units of work it is split into, and the ordered events that tell a client what happened. A client can ask for the state of a job after any restart and get the same answer.

## Context

The brief weighs "Data model and API design: what the core objects are, and what a client can do with them" under engineering fundamentals, and tests the service by killing containers in the middle of a job. Whatever a job has reached must therefore be in the database, and a state that makes no sense must be impossible to store.

The data access library is Drizzle with migrations applied by the application's own code, chosen by the run in `tools/probes/data-access/` (ADR 0005): 18 MB at runtime against 329 MB, no generation step and no native binary to apply migrations. PostgreSQL is chosen in ADR 0003. Both choices are already made by completed runs, and DT-009 writes them up in parallel, so this ticket does not wait for the records. This ticket creates the package `packages/db`: the connection, the migration runner, the two database roles and the schema of the core domain. Other domains (ledger, memo, accounts, uploads, quarantine, runs, tokens, glossary, chat, blocks) add their own schema file under `packages/db/src/schema/` and their own migration directory under `packages/db/migrations/<domain>/` in their own tickets.

A migration directory may depend on another: it declares that in its own `after` file, which lists the directories that must be applied first. The runner orders the directories from those files, so `accounts` is applied after the core tables it references, and no ticket edits a shared list to get its order.

Tables of this ticket: `jobs`, `documents`, `blocks`, `units`, `job_events`. A job has one of the states `received`, `checking`, `queued`, `running`, `succeeded`, `failed`, `cancelled`. It stores the source as tagged columns (an upload with its content hash, or a YouTube video id with the caption kind), `source_language` with `source_language_origin` (`user` or `detected`), `target_language`, `error_code`, and an idempotency key that is unique per account. A unit row carries its state, a count of failures its handler reported, a count of deliveries, a dead reason, and `text_source` (`engine`, `memo` or `shared_call`), which says where its text came from; the worker runtime (DT-057) and the translation stage (DT-024) write those columns.

Two roles exist. Migrations run as `migrator`. The application connects as `app`, which can read and write rows and cannot change the schema.

`job_events` rows carry a sequence number per job. The worker appends progress events, and the transition function appends one event for every state change in the transaction that changes the state, so a job that succeeds, fails or is cancelled on any path (Markdown, subtitles, PDF, a unit that ends dead, a cancel request) has a terminal event without its handler writing one. The status resource (DT-040) and the progress stream (DT-044) read them.

## Acceptance

A1. When the migrations run on an empty database, the system shall create the tables `jobs`, `documents`, `blocks`, `units` and `job_events`, and a second run shall change nothing and exit 0. → test: packages/db/src/migrate.int.spec.ts::migrations apply on an empty database and a second run is a no-op

A2. If a job row is written with a state outside the seven job states, with both source kinds set, with neither source kind set, with `failed` and no `error_code`, or with a `source_language` that has no `source_language_origin`, then the system shall refuse the row with a constraint violation. → test: packages/db/src/schema/jobs.int.spec.ts::rows that describe an impossible job are refused by the database

A3. The system shall change the state of a job through one transition function only, and for every ordered pair of the seven states that function shall either perform the transition and append one job event carrying the new state in the same transaction, or refuse it and append nothing, according to the transition table, with terminal states accepting no transition; the `app` role shall hold no UPDATE privilege on the column `jobs.state`, and the transition function shall be a database function that runs with the rights of its owner (`SECURITY DEFINER`, with a fixed search path), so that a plain UPDATE of the state as `app` is refused by the database. → test: packages/db/src/job-state.int.spec.ts::every pair of states is allowed with one event in the same transaction or refused with none, and a plain update of the state as app is refused

A4. If two jobs are inserted for one account with the same idempotency key, then the system shall refuse the second with a unique violation, and the same key under another account shall be accepted. → test: packages/db/src/schema/jobs.int.spec.ts::an idempotency key is unique per account

A5. When 20 writers append events to one job at the same time, the system shall give each event the next sequence number, so that the stored numbers are 1 to 20 with no gap and no duplicate, and `(job_id, seq)` shall be unique. → test: packages/db/src/job-events.int.spec.ts::twenty concurrent appends give a gapless sequence

A6. While connected as the role `app`, the system shall refuse every DDL statement, and the migration runner shall refuse to start when it is given the `app` credentials. → test: packages/db/src/roles.int.spec.ts::the application role cannot change the schema

A7. When the process is restarted after a job has units in different states and events written, the system shall return from one status query the job with its `improved_blocks` count and `low_confidence` flag and count, the count of units per state with their failure count, delivery count, dead reason and `text_source`, and the last event, equal to what was written before the restart. → test: packages/db/src/status-query.int.spec.ts::status after a restart equals what was written

A8. The system shall keep each domain in its own schema file and its own migration directory, and the migration runner shall apply the directories in the order their `after` files declare, the same on every run, without any edit to a shared list; if the `after` files form a cycle or name a directory that does not exist, then the system shall refuse to run and name the directories. → test: packages/db/src/migrate.int.spec.ts::a fixture directory that declares it comes after the core tables is applied after them, and a cycle is refused

## Test plan

Integration tests run against a real PostgreSQL started by Vitest, the runner chosen by the run in `tools/probes/test-runner/` (ADR 0014). There is no fake for the database in this package.

A8 uses two fixture directories: one whose name sorts before the core directory and declares that it comes after it, with a foreign key to `jobs`, so an alphabetical order would fail on the missing table.

A7 is the reader test for `jobs`, `units` and `job_events` as durable records: the status query is the function the status resource calls, and the test opens a new connection pool before it reads.

The transition table in A3 is written once in the package and the test iterates over all 49 pairs, so adding a state without deciding its transitions fails the test.

Mutation for A2: drop the check constraint that ties `failed` to `error_code`; the impossible-row test goes red.

Mutation for A3: let the transition function accept a move out of `succeeded`; the pair test goes red.

Mutation for A3, the event: append the event only for the move to `running`; the pair test goes red on every other allowed pair, among them the moves to `succeeded`, `failed` and `cancelled`, with a state change and no event.

Mutation for A3, the single path: grant UPDATE on `jobs.state` to `app` in the migration; the plain-update case goes red, because the statement the test sends as `app` now succeeds and changes a state with no event.

Mutation for A4: drop the unique key on account and idempotency key; the idempotency test goes red.

Mutation for A5: compute the next sequence number with a plain `max + 1` read outside the lock; the concurrent append test goes red with a duplicate or a refused insert.

Mutation for A6: grant CREATE on the schema to `app`; the roles test goes red.

Mutation for A8: order the directories by name; the ordering test goes red on the foreign key to a table that does not exist yet.

## Out of scope

The ledger tables (DT-018) and the memo table (DT-029). Accounts, sessions and tokens (DT-043, DT-049): `jobs.account_id` is a plain column here and gets its foreign key in DT-043, whose migration directory declares that it comes after the core tables. The `uploads` table, which DT-045 creates in its own schema file and migration directory and DT-050 extends. The queue library's own schema: DT-021 installs it with the `migrator` role through this runner, and the runtime never migrates it. HTTP routes (DT-040).

## Open questions

- Whether translated block text is stored in `blocks` or in a table per target language. Default: a child table keyed by block and target language, so that the source text is never overwritten and a second language is a new row.
- How long finished jobs and their documents are kept. Default: no automatic deletion in the first version; the retention period is stated in DECISIONS.md as not built.
