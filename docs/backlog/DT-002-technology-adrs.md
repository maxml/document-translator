---
id: DT-002
title: Set up the ADR framework and record the queue and ledger choices with reproducible runs
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: []
owns: [docs/adr/0000-template.md, docs/adr/README.md, docs/adr/0004-*, docs/adr/0011-*, tools/adr/**, tools/probes/queue-transaction/**, tools/probes/stale-worker/**, tools/probes/queue-heartbeat/**, tools/probes/ledger/**, docs/decisions/DT-002.md, docs/prompts/DT-002.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

Decision records have one template and one checker, and the two choices that decide whether a restart loses or repeats work (the queue and the ledger) each have a record that argues it against the alternatives a reviewer would name and rests on a run that anyone can repeat with one command from this repository.

## Context

The brief asks the README to explain "the decisions behind" the architecture, and the review ends with a conversation about them.

This project requires that the records compare technologies with each other, that every record shows where the chosen option is better and where it is worse than the named alternatives, and that every record rests on a run reproducible from a script and a command kept in the repository. That an option came with the starter is no reason for it. Versions quoted in a record are the latest in the registry on the day they were read. The queue is pg-boss on PostgreSQL; the record still has to argue it.

The record for the queue (0004) is the model of what a record looks like: drivers, options, the probe table, what the chosen option makes worse, and what would make us revisit.

Records in this ticket: 0004 pg-boss against a hand-written table with `SKIP LOCKED`, Graphile Worker, BullMQ on Redis, a message broker and a workflow engine; 0011 an append-only ledger and the memo table in PostgreSQL against a JSON lines file and an event store. The other data-plane records are DT-009 (database, data access, test runner) and DT-016 (file storage).

A first stale-worker run exists. A worker paused past the expiry was resumed in two situations: the other worker had already completed the item, and the other worker had fetched it and not completed it. Without a guard, the stale worker completed an item another worker was still processing; with the guard around completion, 18 assertions passed. That run is no longer evidence for the design, for three reasons. Its ledger was keyed on unit and event, and the ledger of this project keys on the logical call, the attempt number and the event (record 0011), so a stale worker writes under its own attempt and no unique key refuses it in either situation. It guarded completion only, and a handler writes before completion too. And it tested the guard as a whole. This ticket runs it again on the ledger schema of record 0011, with the fence on every write and the parts removed in the combinations of A6.

The queue library never raises for a stale attempt; the caller has to read the number of affected rows. In pg-boss 12.41.0 the attempt form `complete(name, { id, retryCount })` filters on `state = 'active' AND retry_count = $4`, and the bare-id form filters on the active state only (`dist/plans.js`, function `completeJobsUpdate`); record 0004 cites that file and function with the version and the date it was read. Expiry by heartbeat and the privileges the application role needs on the queue's own schema were not run before, and this ticket adds those runs as well.

## Acceptance

A1. The system shall provide `docs/adr/0000-template.md` with these sections: Status, Date, Confidence, Context and problem statement, Decision drivers, Considered options, Decision outcome, Consequences, Pros and cons of the options, Reproduce, Not tested, Links, and shall generate `docs/adr/README.md` from the records so that a stale index fails the check. → command: `node tools/adr/check.mjs --template` exits 0, and `node tools/adr/index.mjs --check` exits 0

A2. If a record lacks two rejected options with a reason each, a consequence that says what the chosen option makes worse, a registry read date next to every version it quotes, a Not tested section, or a Reproduce section that names a probe directory under `tools/probes/` holding a `run.sh` and the committed output of the quoted run, or if two records name the same probe directory, then the system shall fail the check and name the record and the missing part. → test: tools/adr/check.spec.mjs::each missing part fails with its own message and a probe directory shared by two records fails

A3. The system shall contain accepted records 0004 and 0011, each comparing the alternatives listed in Context. → command: `node tools/adr/check.mjs` exits 0 and lists both records as accepted

A4. When the Reproduce command of a record is run on a clean checkout with Docker available, the system shall exit 0 and print the rows the record quotes, and the queue transaction run shall include a start as the application role with the queue library's schema migration switched off against a database prepared by the migrator role. → command: `tools/probes/queue-transaction/run.sh`, `tools/probes/stale-worker/run.sh`, `tools/probes/queue-heartbeat/run.sh` and `tools/probes/ledger/run.sh` each exit 0, and `node tools/adr/check.mjs --compare-output` reports no difference from the tables in the records

A5. The system shall state in record 0004 the delivery guarantee (at least once), what makes a retried unit free of double billing, the measured time for an item to return after its worker is killed, and the fence as it was run: every durable write of a handler happens in a transaction that locks the queue's row for the item and requires the state active and the retry count this worker fetched, refusing with `stale_attempt` naming both attempts, and completion uses the attempt form of the library's complete with exactly one affected row; with the result for both situations (the other worker already completed; the other worker fetched and is still running), the statement that no unique key stops a stale worker, and the library source file and function the attempt form was read in. → command: `node tools/adr/check.mjs --require 0004 guarantee,double-billing,kill-return-time,fence-parts,both-situations,library-source` exits 0

A6. When `tools/probes/stale-worker/run.sh --parts` is run on a ledger keyed as record 0011 states, the system shall first run the second situation with the attempt form of complete and no other check, so that its predicate is observed, and then print five rows that record 0004 quotes: the check and the affected-row count removed together (red: a second `settled` success or the item completed by the stale worker, in both situations); the lock and the affected-row count removed together (red: a stale `settled` committed while the item is active at the other attempt, interleaved case); the check removed alone (red: a mid-handler stale write commits, and the refusal lacks `stale_attempt` with both attempts); the lock removed alone (red: more than one delivery and more than one external call in the interleaved case); the affected-row count removed alone (green, recorded as a second fence under the lock). → command: `tools/probes/stale-worker/run.sh --parts` exits 0 and prints five rows, four with at least one red assertion and the fifth green and labelled `second fence`

A7. When `tools/probes/queue-heartbeat/run.sh` is run, the system shall keep one handler alive for three times the expiry and print the number of deliveries of its item, then kill a worker and print the seconds until its item is delivered again, and record 0004 shall name the mechanism that keeps a live handler from being delivered twice (heartbeat or lease extension) with those rows. → command: `tools/probes/queue-heartbeat/run.sh` exits 0 and prints `deliveries: 1` for the live handler

A8. The system shall state in record 0011 that the application role holds INSERT and SELECT on the ledger and nothing else, how a call is identified (job, subject, stage and attempt number), and what remains exposed when a call was reserved and never settled, and the ledger run shall show UPDATE, DELETE and TRUNCATE refused for that role. → command: `tools/probes/ledger/run.sh` prints three refusals, and `node tools/adr/check.mjs --require 0011 app-role,call-identity,outcome-unknown` exits 0

## Test plan

The checker has its own tests on fixture records, one fixture per missing part. The probe scripts start their own PostgreSQL container, record its id, and stop it by that id when they finish. Worker processes a probe starts are stopped by the pid and start time recorded at spawn.

`docs/adr/README.md` is a generated file and is edited by nobody. The tickets that add records later run the generator; they do not own the index.

A4 is the test that the records are honest: the tables in the records are compared with fresh output, and timing columns are compared within the tolerance each record states.

A6 is new work. The probe's handler writes one `settled` row in the middle and completes at the end, so both a mid-handler write and the completing write are exercised. Under the lock, the check and the affected-row count test the same row version at completion, which is why the fifth row is green; the record states that and does not claim the count is pinned by a single mutation. If a row comes out in another colour than stated, the record reports what was seen and the worker runtime ticket (DT-057 A2) follows the record.

Mutation for A2: delete the Reproduce section from a fixture record; the checker test goes red. Point two fixture records at one probe directory; the checker test goes red.

Mutation for A7: switch the heartbeat off in the probe; the run prints a second delivery and exits non-zero.

## Out of scope

The other data-plane records (DT-009, DT-016). The application-plane records (DT-005, DT-019, DT-037). Records that come from the investigations: translation engine and memoization (DT-015), transcript source (DT-011), units and context (DT-012), upload safety (DT-013), PDF engine (DT-014). Implementing the queue package (DT-021) and the worker runtime (DT-057).

## Open questions

- Whether the affected-row count stays although no single mutation pins it. Default: it stays, as the second fence at completion, because the library reports a stale attempt as zero rows and raises nothing; a measured cost of the row lock under load would reopen which parts are kept.
- Heartbeat or a longer expiry per kind of work. Default: heartbeat, because a PDF run takes minutes and a long expiry delays recovery after a kill by the same minutes; the run in A7 failing to hold a live handler would change it.
