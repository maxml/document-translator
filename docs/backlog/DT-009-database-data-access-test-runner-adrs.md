---
id: DT-009
title: Record the database, data access and test runner choices with their runs
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: [DT-001, DT-002]
owns: [docs/adr/0003-*, docs/adr/0005-*, docs/adr/0014-*, tools/probes/database/**, tools/probes/data-access/**, tools/probes/test-runner/**, docs/research/stack/**, docs/decisions/DT-009.md, docs/prompts/DT-009.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

The database, the library the code talks to it through, the test runner and the TypeScript version each have a record that says which questions its run asked, what it did not measure and why the choice follows, and each run can be repeated from its own folder in this repository.

## Context

This project requires that every decision record rests on a run anyone can repeat and keeps three things apart: the questions asked with the result per question, what was not measured and where the options are known to differ, and the decision. The template and the checker come from DT-002.

Records in this ticket: 0003 PostgreSQL against SQLite and MongoDB; 0005 the data access library, Prisma against Drizzle and plain SQL; 0014 the test runner, Jest against Vitest, together with fakes behind ports, a real PostgreSQL in tests against an embedded database, and the TypeScript version the workspace pins.

Two of the runs exist and their results are fixed. They were made on a busy shared machine, so the records quote ratios and orders of magnitude and state the load next to every timing.

Data access (run kept in `tools/probes/data-access/`, Prisma 7.10.1 against Drizzle 0.45.4). The library is Prisma at the latest stable 7.x.

- Questions asked and results. Sharing one transaction with the queue library: both libraries ran the queue's send and complete inside one transaction with a ledger insert through the queue library's own adapter for each, and gave the same four outcomes (rollback leaves no job and no ledger row, commit leaves both). Unique violation: both surface it with the constraint name; Prisma reports `P2002` for a model call and `P2010` for a raw insert with the database's code 23505 inside, so a check for `P2002` alone misses the raw case. Plain SQL migrations: both applied the same SQL for the trigger and the role limited to INSERT and SELECT, and the role test and its two mutations gave the same rows. Dependency injection under NestJS: both work; the injected Prisma object is a proxy, so an `instanceof` test on it is false.
- Measured outside those questions. Install size at runtime 329 MB for Prisma against 18 MB for Drizzle. Prisma needs a generation step (4 to 5 seconds) and its command line tool with a native binary of 23.5 MB in the image to apply migrations; Drizzle applies migrations from the application's own code. Cold start had a median of 0.87 s for Prisma against 2.87 s for Drizzle under that load. Prisma's interactive transaction has a default timeout of 5 seconds, and a 7 second transaction failed with `P2028`; Drizzle has no such timeout. Drizzle's own type files need `skipLibCheck`.
- Not measured, and where the two are known to differ: a schema-first generated client against a SQL-first query builder, the migration engine (history table, drift detection, shadow database), the transaction API, typed raw SQL, a built container image, connection pool exhaustion, nested transactions, query performance, and operating systems other than Linux.
- Exposure of this product to each difference not measured, with the ticket that would show a problem. Connection pool exhaustion: exposed, because every fenced write holds a pooled connection for the length of its transaction; the relations of the deadlines module (DT-095 A2), the mapped errors of DT-021 A5 and the load run of DT-061 would show it. Nested transactions: exposed, and the design forbids them, since a fenced write is the outermost transaction (DT-021). The transaction API and its timeout: exposed and measured above (`P2028`). Typed raw SQL: exposed for the tables of the queue library, which have no model; DT-020 states the rule for those queries and DT-021 A5 tests it on the lock query. The migration engine: exposed; DT-020 A1 would show it. A built container image: exposed; the footprint of DT-001 A7 would show it. Query performance: exposed; DT-061 would show it. Operating systems other than Linux: no exposure, since the product runs in Linux containers.
- Decision. Prisma. For it: the shorter cold start, a median of 0.87 s against 2.87 s, which is paid at every restart of a worker and so in every recovery this product is tested for, and a migration tool with a history table that the one-shot migrator uses as it is. Against it: 329 MB against 18 MB at runtime, a generation step of 4 to 5 seconds at build, a native binary in the image, and a default transaction timeout that fails a long transaction. The record states those costs as accepted and what each obliges. It may add that the workspace this project began from already ships and wires this library; it gives that no weight as a reason, names nothing and describes nothing about that workspace. What the choice obliges: the transaction timeout is derived from the work inside a fenced write and set explicitly (DT-095 A3, DT-021 A5), no handler puts unbounded work into one transaction (DT-021, DT-024 A1), the transaction timeout `P2028` and the pool wait error, which this run did not produce and which DT-020 A4 provokes and records, are mapped at one place with the unique violations `P2002` and `P2010` (DT-020 A4), and the trigger, the roles and the queue's schema stay plain SQL inside Prisma migrations (DT-020, DT-018, DT-021).

Test runner (run kept in `tools/probes/test-runner/`, Jest 30.5.2 against Vitest 5.1.2, with TypeScript 7.0.2 installed). The runner is Jest for the API, the worker and the packages. The web application keeps the runner the generated workspace gives it; DT-001 writes its name into `AGENTS.md`, record 0014 quotes it from there, and until the workspace exists the tickets name web tests by file and test name and run them with `pnpm nx test web`.

- Questions asked and results. Decorator metadata: the same three dependency injection tests pass under Jest with a compiling transformer, under Vitest with a plugin and under Vitest alone, and all three fail in every configuration when metadata is switched off. Native ESM: the framework's packages are ESM only; Jest ran them with Node's experimental modules flag, an ESM extension setting and one name mapping, and Vitest ran them with no flag. Speed on three tests: Jest with a compiling transformer and Vitest are within the noise of the machine (cold 1.9 to 4.2 s); the type-checking Jest transformer is five to ten times slower and does not run on TypeScript 7 at all, since its peer range excludes it and the compiler no longer exposes the API it needs.
- Not measured, and where the two are known to differ: the mocking model for ES modules, how stable the ESM flags are across Node releases, watch mode on a real workspace, large suites, coverage, and the runner with test isolation off. A caveat seen on the way: Vitest's transform cache is not keyed by plugin options.
- Exposure of this product to each difference not measured, with the ticket that would show a problem. The mocking model for ES modules: no exposure, because tests reach other parts through fakes behind ports and mock no module (A6). The stability of the ESM flags across Node releases: exposed; the version check of DT-006 and the pipeline of DT-008 would show it at the next Node release. Large suites and coverage: exposed in the duration of the pipeline; DT-008 would show it. Watch mode and the runner with isolation off: no exposure, since no acceptance line uses either.
- Decision. Jest, by this project's ruling that the backend keeps one runner, with its cost stated: for the ESM-only framework packages it needs Node's experimental modules flag, an ESM extension setting and one name mapping, where Vitest needed no flag, and the type-checking transformer cannot be used on the newer TypeScript major. The rows show no measured gain for Jest: the dependency injection tests pass in both and the speed on three tests is within the noise of the machine. The record says that in those words, and says that Vitest is the alternative to take if the ESM flags break on a Node release. It may add that the workspace this project began from already ships and wires this runner, with no weight as a reason and no description of that workspace.

TypeScript is pinned to 6.0.x. TypeScript 7.0.2 has no programmatic compiler API, and the lint and build tools of the workspace do not accept it: typescript-eslint, the Nx JavaScript plugin and the Next.js lint configuration declare peer ranges that end below it (`<6.1.0`, `^5.8 || ^6`). The two runs above were made with 7.0.2 installed, so A3 repeats the test runner run on the pinned version. The pin is recorded as deliberately behind the registry in DT-006 with the condition that ends it.

## Acceptance

A1. The system shall contain accepted records 0003, 0005 and 0014 that pass the checker from DT-002, including its three-part structure and its wording rule, each comparing the alternatives listed in Context. → command: `node tools/adr/check.mjs` exits 0 and lists the three records as accepted

A2. When `tools/probes/data-access/run.sh` is run, the system shall print for both libraries the transaction outcomes with the queue library (rollback leaves no job and no ledger row, commit leaves both), the unique violation as each library surfaces it for a model call and for a raw insert, the role test, the install size, the cold start and the outcome of a transaction longer than the default timeout, and record 0005 shall name Prisma as chosen with its version, those rows under the question each answers, the differences not measured with this product's exposure to each and the ticket that would show it, and the decision with the measured rows for and against the choice as Context gives them. → command: `tools/probes/data-access/run.sh` exits 0, `node tools/adr/check.mjs --compare-output 0005` reports no difference, and `node tools/adr/check.mjs --require 0005 questions,not-measured,exposure,decision,rows-for,rows-against,chosen-prisma,obligations` exits 0

A3. When `tools/probes/test-runner/run.sh` is run on the pinned TypeScript 6.0.x, the system shall run the same three dependency injection tests under Jest with the configuration the workspace uses and under Vitest, show them failing when decorator metadata is switched off, and print the flags and settings Jest needed for the ESM-only framework packages, and record 0014 shall name Jest as chosen with those rows under the question each answers, the differences not measured with this product's exposure to each, and the decision as Context gives it, with the cost of the choice and the statement that the rows show no measured gain for it. → command: `tools/probes/test-runner/run.sh` exits 0, `node tools/adr/check.mjs --compare-output 0014` reports no difference, and `node tools/adr/check.mjs --require 0014 questions,not-measured,exposure,decision,cost-of-choice,chosen-jest` exits 0

A4. When `tools/probes/database/run.sh` is run, the system shall show on PostgreSQL the three things the design needs from the database (a row lock that serialises two writers on one job, a unique key that refuses a second identical ledger event, and a role limited to INSERT and SELECT on one table) and shall print for SQLite and MongoDB which of the three each provides, and record 0003 shall rest on that table. → command: `tools/probes/database/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0003` reports no difference

A5. The system shall list in each record's Not tested section what its run did not cover: for 0005 a built container image, connection pool exhaustion, nested transactions, query performance, and operating systems other than Linux; for 0014 coverage, large suites and the runner without test isolation. → command: `node tools/adr/check.mjs --require 0005 not-tested` and `node tools/adr/check.mjs --require 0014 not-tested` exit 0

A6. The system shall state in record 0014 that tests reach external services only through fakes behind ports and reach PostgreSQL as a real container started by the test setup, with the reason an embedded database was rejected. → command: `node tools/adr/check.mjs --require 0014 fakes-behind-ports,real-postgres` exits 0

A7. The system shall state in record 0014 the TypeScript version the workspace pins, that the newer major has no programmatic compiler API, and the peer range of each tool that excludes it as read from the registry with the date, and `tools/probes/test-runner/run.sh --peer-ranges` shall print those ranges fresh. → command: `tools/probes/test-runner/run.sh --peer-ranges` exits 0, and `node tools/adr/check.mjs --require 0014 typescript-pin,peer-ranges` exits 0

## Test plan

The research reports on the stack and on how far each layer was examined, with their sources, are kept under `docs/research/stack/` and are listed with the rerun commands of the probes by the research index (DT-002 A4). Before the files this ticket brings in are committed, the entry gate of DT-002 is run on them (`node tools/adr/entry-gate.mjs <paths>`, DT-002 A4), and its output is committed in `docs/decisions/DT-009.md`.

Each probe script installs its own dependencies in its folder, starts its own PostgreSQL container, records the container id and stops it by that id. The output of the quoted run is committed next to the script, with the machine, the core count and the load average at each step.

Mutation for A3, part of the run itself: with decorator metadata off, all three tests fail in every configuration, which shows the dependency injection test is a real tripwire.

Mutation for A2, part of the run itself: grant UPDATE to the restricted role and disable the row trigger; the role test goes red with the update allowed.

Mutation for A2, the wording: write "Prisma and Drizzle are equivalent" or "the differences not measured are not risks this product carries" into record 0005; the checker's wording rule (DT-002 A2) goes red and names the sentence.

Timings are compared within the tolerance each record states. Sizes, statuses and error texts are compared exactly.

## Out of scope

The queue and ledger records (DT-002). The storage record (DT-016). The schema and the migrations themselves (DT-020).

## Open questions

- Major version of PostgreSQL. Default: the newest major that is past its first minor release on the day of the record, pinned by digest in compose; a queue library release that does not support it would change it.
- Whether the size of the data access library in the image matters. Default: no, it is paid once per image pull; a measured image size that breaks the footprint the README promises (DT-001 A7) would reopen it.
- Which transformer Jest uses. Default: the compiling transformer the generated workspace is configured with; A3 prints its name and the run fails if the three tests do not pass on it.
