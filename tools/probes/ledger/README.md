# Probe: ledger

Measures the append-only ledger and the memo table in PostgreSQL, accessed through Prisma 7.10.1, against a JSON lines file on the same questions. Feeds record 0011.

Rerun: `tools/probes/ledger/run.sh` (needs Node 24, npm, Docker). The committed output of the last run is `output/run-output.txt`. The script starts its own PostgreSQL container (`postgres:19`) and stops it by the recorded id.

## Call identity

A call is identified by job id, subject, stage and attempt number; a ledger row adds the event (`reserved`, `settled`, `failed`, `unknown`). The unique key is (job, subject, stage, attempt, event), so two attempts never collide on it.

## Sections of the output

- A, `roles.mjs`: the application role inserts and reads; UPDATE, DELETE and TRUNCATE are each refused with PostgreSQL code 42501 (`refusals: 3`); the privileges of the role on the ledger are listed (SELECT and INSERT only); the owner role can still update and delete (the guarantee holds for the application role, not for the migrator); the same call and event twice raises P2002 while the same call at the next attempt is inserted.
- B, `calls.mjs`: cases C1 to C4 with a simulated external service that counts calls. C2 shows that a retry after a crash between the external call and the `settled` write calls again (two calls) and leaves attempt 0 reserved and never settled; C3 shows a retry that reads the view of open reservations and does not call again (one call), at the price of an unresolved unit whose outcome is unknown; C4 shows a repeated request answered from the memo table with no call.
- C, `jsonl.mjs`: the same questions asked of a JSON lines file: it cannot take part in the database transaction (J1), concurrent appends from two threads stayed intact (J2), the account that writes the file can rewrite an old line (J3), and finding open reservations needs a full scan (J4).

## What remains exposed

A call that was reserved and never settled leaves a row in the view `ledger_open_reservations`. Nothing in the database says whether the external service charged for it. The probe measures the two policies (call again, or flag and stop); which one the product uses is a decision in the record. The migrator role is not constrained by the ledger's grants.

## Limits of what was measured

- An event store was not run; the record names it as not measured.
- JSON lines concurrency was measured with two threads of one process on a local file system, not with separate processes, network file systems or lines larger than the page size.
- The `external calls` and `open reservations` numbers in section B count what this run did; the whole-database open reservation count also includes the two rows left by section A.
- Timing was not measured.
