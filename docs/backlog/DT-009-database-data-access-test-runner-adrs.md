---
id: DT-009
title: Record the database, data access and test runner choices with their runs
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: [DT-002]
owns: [docs/adr/0003-*, docs/adr/0005-*, docs/adr/0014-*, tools/probes/database/**, tools/probes/data-access/**, tools/probes/test-runner/**, docs/decisions/DT-009.md, docs/prompts/DT-009.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

The database, the library the code talks to it through, and the test runner each have a record with the measured rows that decided it, and each run can be repeated from its own folder in this repository.

## Context

This project requires that every decision record compares named alternatives and rests on a run anyone can repeat. The template and the checker come from DT-002.

Records in this ticket: 0003 PostgreSQL against SQLite and MongoDB; 0005 the data access library, Drizzle against Prisma and plain SQL; 0014 the test runner, Vitest against Jest, together with fakes behind ports and a real PostgreSQL in tests against an embedded database.

Two of the runs exist and their results are fixed. They were made on a busy shared machine, so the records quote ratios and orders of magnitude and state the load next to every timing.

Data access (run kept in `tools/probes/data-access/`). Both libraries ran the queue library's send and complete inside one transaction with a ledger insert, rolled back cleanly, surfaced a unique violation with the constraint name, and applied the same plain SQL for the trigger and the restricted role. Drizzle is chosen: 18 MB installed at runtime against 329 MB, no generation step, migrations applied by the application's own code with no command line tool and no native binary in the image, and no default transaction timeout (the other library failed a 7 second transaction at its 5 second default). What Drizzle makes worse: a cold start with a median of 2.87 s against 0.87 s under that load, raw SQL whose result types are asserted by hand where the other library derives them from the database, and a type check that needs `skipLibCheck`.

Test runner (run kept in `tools/probes/test-runner/`). Vitest is chosen. ts-jest does not run on TypeScript 7: its peer range excludes it, and forced past that it stops because the compiler no longer exposes the API it needs. Jest with a different transformer works and needs an experimental flag and extra mapping because the framework's packages are ESM only. Vitest alone emitted decorator metadata and ran the three dependency injection tests with a five-line configuration. A caveat goes into the record: its transform cache is not keyed by plugin options, so changing transformer settings needs a cache clear.

## Acceptance

A1. The system shall contain accepted records 0003, 0005 and 0014 that pass the checker from DT-002, each comparing the alternatives listed in Context. → command: `node tools/adr/check.mjs` exits 0 and lists the three records as accepted

A2. When `tools/probes/data-access/run.sh` is run, the system shall print for both libraries the transaction outcomes with the queue library (rollback leaves no job and no ledger row, commit leaves both), the unique violation as each library surfaces it, the role test, the install size and the cold start, and record 0005 shall name Drizzle as chosen with those rows and with what it makes worse. → command: `tools/probes/data-access/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0005` reports no difference

A3. When `tools/probes/test-runner/run.sh` is run, the system shall run the same three dependency injection tests under each configuration, show them failing when decorator metadata is switched off, and print the exact text with which the type-checking Jest transformer stops on the current TypeScript, and record 0014 shall name Vitest as chosen with those rows and the cache caveat. → command: `tools/probes/test-runner/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0014` reports no difference

A4. When `tools/probes/database/run.sh` is run, the system shall show on PostgreSQL the three things the design needs from the database (a row lock that serialises two writers on one job, a unique key that refuses a second identical ledger event, and a role limited to INSERT and SELECT on one table) and shall print for SQLite and MongoDB which of the three each provides, and record 0003 shall rest on that table. → command: `tools/probes/database/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0003` reports no difference

A5. The system shall list in each record's Not tested section what its run did not cover: for 0005 a built container image, connection pool exhaustion, nested transactions, query performance, and operating systems other than Linux; for 0014 coverage, large suites and the runner without test isolation. → command: `node tools/adr/check.mjs --require 0005 not-tested` and `node tools/adr/check.mjs --require 0014 not-tested` exit 0

A6. The system shall state in record 0014 that tests reach external services only through fakes behind ports and reach PostgreSQL as a real container started by the test setup, with the reason an embedded database was rejected. → command: `node tools/adr/check.mjs --require 0014 fakes-behind-ports,real-postgres` exits 0

## Test plan

Each probe script installs its own dependencies in its folder, starts its own PostgreSQL container, records the container id and stops it by that id. The output of the quoted run is committed next to the script, with the machine, the core count and the load average at each step.

Mutation for A3, part of the run itself: with decorator metadata off, all three tests fail in every configuration, which shows the dependency injection test is a real tripwire.

Mutation for A2, part of the run itself: grant UPDATE to the restricted role and disable the row trigger; the role test goes red with the update allowed.

Timings are compared within the tolerance each record states. Sizes, statuses and error texts are compared exactly.

## Out of scope

The queue and ledger records (DT-002). The storage record (DT-016). The schema and the migrations themselves (DT-020).

## Open questions

- Major version of PostgreSQL. Default: the newest major that is past its first minor release on the day of the record, pinned by digest in compose; a queue library release that does not support it would change it.
- Whether the slower cold start of the chosen data access library matters. Default: no, it is paid once per process; a measured start of the API or the worker over the health check's start period would change it.
