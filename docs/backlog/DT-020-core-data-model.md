---
id: DT-020
title: Create the core data model for jobs, documents, units and job events
status: proposed
priority: P0
size: M
risk: low
epic: EP-02
depends_on: [DT-001]
owns: [packages/db/**, compose/migrate.yml, tools/db-errors/**, docs/decisions/DT-020.md, docs/prompts/DT-020.md]
must_not_touch: [packages/db/prisma/schema/ledger.prisma, packages/db/prisma/schema/memo.prisma]
---
## Goal

The core objects of the service exist as tables with their rules enforced by the database: a translation job, the document it works on, the units of work it is split into, and the ordered events that tell a client what happened. A client can ask for the state of a job after any restart and get the same answer.

## Context

The brief weighs "Data model and API design: what the core objects are, and what a client can do with them" under engineering fundamentals, and tests the service by killing containers in the middle of a job. Whatever a job has reached must therefore be in the database, and a state that makes no sense must be impossible to store.

The data access library is Prisma at the latest stable 7.x, which the workspace this project began from already ships and wires (ADR 0005, run in `tools/probes/data-access/` on 7.10.1). PostgreSQL is chosen in ADR 0003. DT-009 writes both records in parallel, so this ticket does not wait for them. This ticket creates the package `packages/db`: the Prisma client and its connection, the migration step, the two database roles and the schema of the core domain. The schema is split into one file per domain under `packages/db/prisma/schema/`, and other domains (ledger, queue, memo, accounts, uploads, quarantine, runs, tokens, glossary, improve, chat, blocks, plans) add their own file there and their own migration folders in their own tickets.

Migrations are Prisma migrations: folders under `packages/db/prisma/migrations/` named `<timestamp>_<what>_<domain>`, so the name ends with the domain that owns the folder, applied in name order by `prisma migrate deploy`, which a one-shot compose service runs as `migrator` before the API and the worker start. That service exists already: DT-001 ships `compose/migrate.yml` with a placeholder that exits 0, labelled `one-shot`, and writes the dependency of the API and the worker on it in their own fragments. This ticket takes `compose/migrate.yml` over, replaces the placeholder's image and command with the migration step, and edits no other fragment. The two roles exist already, created by the PostgreSQL fragment of DT-001 with the credentials `.env.example` carries, which `.env` overrides when present (DT-001 A1); this ticket's first migration grants their privileges. A ticket adds folders and edits none, so no shared list exists. Order between domains comes from the timestamps: a folder that references the tables of another domain is created after it. What Prisma's schema language cannot express (check constraints, triggers, grants, the transition function) is plain SQL written by hand in the `migration.sql` of the folder. Two branches that grow side by side and are merged in the order opposite to their timestamps leave an unapplied folder dated before an applied one; the step refuses it (A8), and the fix is to rename that unapplied folder to a timestamp after the last applied one, which changes nothing in a database that never ran it.

After the migrations the same one-shot service loads seed data. It runs every `packages/<name>/seed/load.mjs` it discovers, in path order, as `migrator`, each in one transaction, and a loader is written so that a second run with unchanged input changes nothing. A package that needs rows in every database (the system glossary of DT-096, the plan of DT-078) owns its loader and its seed file; this ticket owns the slot and no seed.

Three properties of the library shape this package. The first two were seen in the run of `tools/probes/data-access/`; the third, the pool wait, was not measured there and is mapped by the library's documented error code. The interactive transaction has a default timeout of 5 seconds, so this package exports no transaction helper with a default: a caller passes the timeout, taken from the deadlines module (DT-095), as DT-021 A5 does. The errors a caller must tell apart arrive under library codes, and this package is the one place that knows them. A unique violation arrives as `P2002` from a model call and as `P2010` from a raw statement with the database's code 23505 inside, so `uniqueViolation(error)` recognises both and returns the constraint name. A transaction that passes its timeout arrives as `P2028`, as the run showed. A wait for a pooled connection that passes its limit is documented by the library as `P2024`; no run of ours has produced it, and with a driver adapter the wait may surface as the error of the driver's own pool. `transientDatabaseError(error)` therefore recognises the error that A4's test actually provokes with a pool of one connection, whatever form it takes on the pinned version, and the test records that form in this ticket's decision fragment. The function returns `fenced_write_timeout` or `connection_wait_timeout` and nothing for any other error. Callers use these two functions in place of a code comparison. A library error code written as a literal in a file under `apps/` or `packages/` other than `packages/db` fails a product check, `tools/db-errors/product-check.mjs`, which this ticket owns and `check:product` discovers (DT-001 A8). It reads those two trees and nothing else, so a probe under `tools/`, which compares a code because that is what it measures, is not judged, and the check's own fixture is judged only when the command is given its path. The client is generated, so the build runs the generation step and no generated file is committed.

A row of a table this package does not model (the queue's own tables) is read with a raw query whose result has a declared row type and is checked at run time, column by column, before it is used. The typed SQL feature of the library is left alone, because it needs a live database when the client is generated and the image build has none.

Tables of this ticket: `jobs`, `documents`, `blocks`, `units`, `job_events`. A job has one of the states `received`, `checking`, `queued`, `running`, `succeeded`, `failed`, `cancelled`. It stores the source as tagged columns (an upload with its content hash, or a YouTube video id with the caption kind), `source_language` with `source_language_origin` (`user` or `detected`), `target_language`, `error_code`, `improved_blocks`, the `low_confidence` flag with its count (the three columns the improvement stage of DT-080 and the translation stage of DT-024 fill), an idempotency key that is unique per account, and `deadline_at`, the moment after which the job may no longer run, which intake sets from the deadlines module when it creates the row (DT-045 A6) and the reaper of DT-057 A5 reads. Intake does not know the page count of a PDF yet and sets the deadline for the page limit the job was accepted under; `narrowJobDeadline(tx, jobId, at)` of this package lowers it once the count is known (DT-054 A2): it stores the earlier of the stored moment and the given one and never throws for a later one, so no caller can give a job more time than it was accepted with and no caller's write is rolled back by it. A document row carries `units_complete`, false until the last batch of units is written (DT-024 A1). A unit row carries its position in the document, unique per document, its state, a count of failures its handler reported, a count of deliveries, a dead reason, and `text_source` (`engine`, `memo` or `shared_call`), which says where its text came from; the worker runtime (DT-057) and the translation stage (DT-024) write those columns.

Two roles exist. Migrations run as `migrator`. The application connects as `app`, which can read and write rows and cannot change the schema.

`job_events` rows carry a sequence number per job. The worker appends progress events, and the transition function appends one event for every state change in the transaction that changes the state, so a job that succeeds, fails or is cancelled on any path (Markdown, subtitles, PDF, a unit that ends dead, a cancel request) has a terminal event without its handler writing one. The status resource (DT-040) and the progress stream (DT-044) read them.

## Acceptance

A1. When the migrations run on an empty database, the system shall create the tables `jobs`, `documents`, `blocks`, `units` and `job_events`, and a second run shall change nothing and exit 0; after the migrations the same step shall run every discovered `packages/<name>/seed/load.mjs` as `migrator`, each in one transaction, and if a loader fails then the step shall exit non-zero and name it, so that the API and the worker do not start. → test: packages/db/src/migrate.int.spec.ts::migrations apply on an empty database and a second run is a no-op, a fixture loader runs after them and is a no-op on the second run, and a failing fixture loader fails the step by name; and `node tools/submodules/compose-check.mjs` exits 0 with `compose/migrate.yml` declaring its `healthcheck` and the label `health.probe: one-shot` (the grammar of DT-001 A6)

A2. If a job row is written with a state outside the seven job states, with both source kinds set, with neither source kind set, with no `deadline_at`, with `failed` and no `error_code`, or with a `source_language` that has no `source_language_origin`, then the system shall refuse the row with a constraint violation; and `narrowJobDeadline` shall store the earlier of the stored `deadline_at` and the given moment for a job that is not terminal, so that a later moment leaves the row unchanged and raises no error. → test: packages/db/src/schema/jobs.int.spec.ts::rows that describe an impossible job are refused by the database, an earlier moment lowers a job deadline, and a later moment leaves it unchanged without an error

A3. The system shall change the state of a job through one transition function only, and for every ordered pair of the seven states that function shall either perform the transition and append one job event carrying the new state in the same transaction, or refuse it and append nothing, according to the transition table, with terminal states accepting no transition; the `app` role shall hold no UPDATE privilege on the column `jobs.state`, and the transition function shall be a database function that runs with the rights of its owner (`SECURITY DEFINER`, with a fixed search path), so that a plain UPDATE of the state as `app` is refused by the database. → test: packages/db/src/job-state.int.spec.ts::every pair of states is allowed with one event in the same transaction or refused with none, and a plain update of the state as app is refused

A4. If two jobs are inserted for one account with the same idempotency key, then the system shall refuse the second with a unique violation, and the same key under another account shall be accepted; `uniqueViolation(error)` shall return the name of the violated constraint both when the insert was a model call and when it was a raw statement, and shall return nothing for any other error; `transientDatabaseError(error)` shall return `fenced_write_timeout` for a transaction that passed its timeout and `connection_wait_timeout` for a wait for a connection that passed its limit, and a library error code written as a literal in a source file under `apps/` or `packages/` other than `packages/db` shall fail the product check with the file named. → test: packages/db/src/errors.int.spec.ts::an idempotency key is unique per account, the violation is recognised with its constraint name from a model call and from a raw insert, a transaction held past its timeout and a pool of one connection waited on past its limit are each recognised by name; and `node tools/db-errors/product-check.mjs` exits 0 on the tree and `node tools/db-errors/product-check.mjs tools/db-errors/fixtures/outside-package` exits non-zero on that fixture tree, whose one file under `packages/other/` compares an error code with a library code

A5. When 20 writers append events to one job at the same time, the system shall give each event the next sequence number, so that the stored numbers are 1 to 20 with no gap and no duplicate, and `(job_id, seq)` shall be unique. → test: packages/db/src/job-events.int.spec.ts::twenty concurrent appends give a gapless sequence

A6. While connected as the role `app`, the system shall refuse every DDL statement, and the migration step shall refuse to start when it is given the `app` credentials. → test: packages/db/src/roles.int.spec.ts::the application role cannot change the schema

A7. When the process is restarted after a job has units in different states and events written, the system shall return from one status query the job with its `improved_blocks` count and `low_confidence` flag and count, the count of units per state with their failure count, delivery count, dead reason and `text_source`, and the last event, equal to what was written before the restart. → test: packages/db/src/status-query.int.spec.ts::status after a restart equals what was written

A8. The system shall keep each domain in its own schema file and in migration folders whose names end with that domain, and the migration step shall apply the folders in name order, the same on every run, without any edit to a shared list; if a folder that has not been applied sorts before one that has, or a folder name ends with a domain that has no schema file, then the system shall refuse to run and name the folder. → test: packages/db/src/migrate.int.spec.ts::a fixture folder for a second domain is applied after the core folder it references, and a fixture folder dated before an applied one is refused by name

## Test plan

Integration tests run on Jest (ADR 0014) against a real PostgreSQL started by the test setup. There is no fake for the database in this package.

A8 uses two fixture folders: one for a second domain with a foreign key to `jobs` and a later timestamp, and one with a timestamp earlier than a folder the database already holds. The second is the case of two branches merged out of order, which would otherwise apply a folder against a schema it was never written for.

The second half of A4 sends the same duplicate insert twice, once through the generated client and once as a raw statement, because the two arrive under different error codes and a handler that knows one of them lets the other through as an unexpected failure.

A7 is the reader test for `jobs`, `units` and `job_events` as durable records: the status query is the function the status resource calls, and the test opens a new connection pool before it reads.

The transition table in A3 is written once in the package and the test iterates over all 49 pairs, so adding a state without deciding its transitions fails the test.

Mutation for A2: drop the check constraint that ties `failed` to `error_code`; the impossible-row test goes red. Second mutation: let `narrowJobDeadline` set whatever it is given; the case of a later moment goes red. Third mutation: let it throw for a later moment; the same case goes red on the error.

Mutation for A3: let the transition function accept a move out of `succeeded`; the pair test goes red.

Mutation for A3, the event: append the event only for the move to `running`; the pair test goes red on every other allowed pair, among them the moves to `succeeded`, `failed` and `cancelled`, with a state change and no event.

Mutation for A3, the single path: grant UPDATE on `jobs.state` to `app` in the migration; the plain-update case goes red, because the statement the test sends as `app` now succeeds and changes a state with no event.

Mutation for A4: drop the unique key on account and idempotency key; the idempotency test goes red. Second mutation: let `uniqueViolation` recognise `P2002` only; the raw insert case goes red. Third mutation: let `transientDatabaseError` recognise the transaction timeout only; the pool case goes red, reported as an unexpected failure. Fourth mutation: let the product check read `apps/` only; the fixture file under `packages/other/` passes and the command goes red.

Mutation for A1: run the seed loaders before the migrations; the fixture loader goes red on a missing table.

Mutation for A5: compute the next sequence number with a plain `max + 1` read outside the lock; the concurrent append test goes red with a duplicate or a refused insert.

Mutation for A6: grant CREATE on the schema to `app`; the roles test goes red.

Mutation for A8: remove the order check from the migration step; the out-of-order fixture is applied and the test goes red.

## Out of scope

The ledger tables (DT-018) and the memo table (DT-029). Accounts, sessions and tokens (DT-043, DT-049): `jobs.account_id` is a plain column here and gets its foreign key in DT-043, whose migration folder is dated after the core one. The `uploads` table, which DT-045 creates in its own schema file and migration folder and DT-050 extends. The queue library's own schema: DT-021 installs it as a plain SQL migration applied by this step as `migrator`, and the runtime never migrates it. HTTP routes (DT-040).

## Open questions

- Whether translated block text is stored in `blocks` or in a table per target language. Default: a child table keyed by block and target language, so that the source text is never overwritten and a second language is a new row.
- How long finished jobs and their documents are kept. Default: no automatic deletion in the first version; the retention period is stated in DECISIONS.md as not built.
