---
id: DT-018
title: Add the append-only ledger with reservations and a per-document budget cap
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-020]
owns: [packages/ledger/**, packages/db/prisma/schema/ledger.prisma, packages/db/prisma/migrations/*_ledger/**, packages/shared-types/src/errors/ledger.ts, packages/shared-types/src/errors/ledger.messages.json, docs/decisions/DT-018.md, docs/prompts/DT-018.md]
must_not_touch: [packages/db/prisma/schema/jobs.prisma]
---
## Goal

Every call that costs money or engine time is written down before it is made and after it returns, so a retried unit of work can prove it was already paid for, a failed or abandoned attempt can be followed by a new one, and one document can never spend more than its cap.

## Context

The brief asks that "a retried unit of work must not double-bill or corrupt output", for "a cost cap per document", and for the cost per document as a number. The queue delivers at least once (ADR 0004), so the queue cannot give that guarantee. The ledger does (ADR 0011).

DECISIONS.md, "Memoized requests, no translation memory": requests to the engine are memoized, and a ledger exists for every job and lives in the database.

Identity has two levels. A logical call is the triple of job id, subject id and stage. The subject id is: the unit id for the stage `engine` on the unit path; the bridged block id for the stage `engine` on the PDF path (DT-038); the job id for the stage `detect`; the pair of unit or block id and turn index for the stage `improve` (on the PDF path one block is improved by one agent run, however many times its string is asked for, DT-038 A1); the pair of chat message id and turn index for the stage `chat`. The content of the call is no part of the identity, so two subjects with the same text are two logical calls, and a resumed agent turn is the same logical call whatever text the model returned earlier.

Every engine call and every model call has exactly one `reserved` and one `settled` event per attempt. A subject that is served without a call of its own, from the memo or from another caller's call that was in flight (DT-029), writes no ledger rows at all: its own row records where its text came from. So two units with equal text in one job produce one engine call and one ledger pair, under the subject that made the call.

A stage is declared where its call is made, with `defineStage`, and the declaration carries what the stage does when a re-delivered item finds an earlier attempt of the logical call with `reserved` and no `settled`: `resend` for the engine stages, `outcome-unknown` for the paid stages. The ledger refuses a reservation for a stage that was not declared, so no call can be made without a policy, whichever handler makes it.

A handler may write to the ledger only while it still holds its queue item. `reserve` and `settle` therefore take a `FencedTx`: a transaction handle of a type this package declares and that only the fenced-write function of the queue package (DT-021) can construct, after it has locked the queue item and checked the attempt. The unique key does not stop a stale worker, because a stale worker writes under its own attempt number.

A call id is a logical call plus an attempt number. `reserve` allocates the attempt number under a lock on the job row, the same lock that guards the cap: one more than the number of `reserved` rows the logical call already has. Two events exist per call id: `reserved`, written before the call, and `settled`, written after it with a status and usage. The unique key is the call id with the event.

The question "was this already done?" is asked of the logical call, through `findSettledSuccess`. It returns a row only when a `settled` event with the status success exists. A `settled` event with an error status, and a `reserved` event with no `settled`, do not answer it, so a transient fault or a killed attempt is followed by a new attempt and never becomes permanent.

An attempt with `reserved` and no `settled` that is older than the listing window is shown in the derived state `outcome_unknown`. That window feeds the on-call view only. What happens when a re-delivered item finds such an attempt is the declared policy of the stage: the engine stages resend (DT-024), and the paid stages apply the outcome-unknown rule at once (DT-068).

The cap is checked inside the reservation, under the lock on the job row, because a check made outside the lock lets parallel workers pass it together.

## Acceptance

A1. If a second `reserved` or a second `settled` event is inserted for the same call id, then the system shall refuse it with a unique violation and leave one row, recognised through `uniqueViolation` of the database package (DT-020 A4) whether the insert was a model call or a raw statement, and when 20 reservations of one logical call race, the system shall give them the attempt numbers 1 to 20 with no number used twice. → test: packages/ledger/src/ledger.int.spec.ts::twenty concurrent reservations of one logical call get twenty distinct attempts

A2. If a stage is declared without `onUnknownOutcome`, then the system shall refuse the declaration, and if a reservation names a stage that was not declared, then the system shall refuse it with `unknown_stage` before any row is written. → test: packages/ledger/src/stages.int.spec.ts::a stage without a policy cannot be declared and an undeclared stage cannot reserve

A3. If a reservation would take the reserved plus settled cost of a job past its cap, then the system shall refuse it with `budget_exceeded` before any row is written, including when 30 reservations of 10 race against a cap of 100. → test: packages/ledger/src/budget.int.spec.ts::thirty concurrent reservations never pass the cap

A4. When a call is settled, the system shall store its status, token counts and cost, and a call whose price is not in the price table shall be stored with an unknown cost and counted as unknown in every total, so that no total treats it as zero. → test: packages/ledger/src/settle.int.spec.ts::an unknown price stays unknown in the totals

A5. The system shall answer `findSettledSuccess` for a logical call only from a `settled` event with the status success, so that after an attempt settled with an error, and after an attempt left with `reserved` only, the lookup returns nothing and a new attempt of the same logical call reserves and settles. → test: packages/ledger/src/logical-call.int.spec.ts::an error-settled attempt and an abandoned attempt are each followed by a new attempt that settles once with success

A6. The system shall key a logical call by job id, subject id and stage, the subject being a unit id, a bridged block id, a job id (stage `detect`), or one of those with a turn index, so that two subjects with equal text never collide and a success settled for one subject never answers `findSettledSuccess` for another. → test: packages/ledger/src/logical-call.int.spec.ts::two units with equal text, two bridged blocks and a detection call of one job are separate logical calls

A7. The system shall expose one reader that returns, per job and per stage, the number of logical calls, attempts, tokens and cost, and one query that lists the attempts of a job in the state `outcome_unknown` once the listing window has passed since their `reserved` event, and both shall equal a seeded ledger after the process is restarted. → test: packages/ledger/src/reader.int.spec.ts::totals and the outcome-unknown list equal the seeded rows after a restart

A8. The system shall make `reserve`, `settle`, `findSettledSuccess` and the reader the only exports of the ledger package that touch the table, `reserve` and `settle` shall accept only a `FencedTx`, whose constructor is reachable only from `packages/queue` (which re-exports it for tests of other packages from its testing entry, DT-021 A1) and from this package's own tests, and while connected as the application role the system shall refuse UPDATE, DELETE and TRUNCATE on the ledger table. → test: packages/ledger/src/surface.int.spec.ts::a write without a fenced transaction does not compile and the application role can insert and select and nothing else

## Test plan

Integration tests run on Jest (ADR 0014) against a real PostgreSQL. No provider and no engine is involved: callers are simulated with stated costs.

The ledger is written through Prisma (ADR 0005). The append-only trigger and the grants of the application role are plain SQL in this ticket's Prisma migration, as the run in `tools/probes/data-access/` applied them. A duplicate insert arrives as `P2002` from a model call and as `P2010` from a raw statement; A1 sends both and expects the same refusal, because a handler that knows one code would report the other as an unexpected failure. The transactions of this package are opened by `fencedWrite`, which passes the transaction timeout explicitly (DT-021 A5); the lock on the job row that guards the cap is held inside that timeout.

A7 is the reader test for the ledger as a durable record: the cost report (DT-064), the on-call view (DT-063) and the status resource read through this reader and nothing else. The seeded ledger holds success-settled, error-settled and abandoned attempts, and the test asserts that an abandoned attempt is counted as possibly paid and an error-settled attempt with no cost as zero cost.

A1 also asserts the older property with fixed attempt numbers: 20 racing inserts of the same call id and event leave one row.

Mutation for A1: allocate the attempt number with a read outside the job row lock; the concurrent test goes red with a duplicate number or a refused reservation.

Mutation for A1, key: drop the unique key on call id and event; the fixed-attempt race goes red with more than one row.

Mutation for A2: give `onUnknownOutcome` a default; the stages test goes red because the declaration without a policy is accepted.

Mutation for A8, privileges: grant UPDATE on the ledger table to the application role; the surface test goes red.

The stale-worker cases themselves (a paused worker whose `settle` arrives after another worker took the item) are tests of the fenced-write function and run in DT-057 A2 on this schema; this package's tests construct a `FencedTx` through the internal constructor, because the ledger is built before the queue package and cannot import from it. Tests of the packages built after the queue (the gateway, the memo) use the constructor of `packages/queue/testing`.

Mutation for A3: remove the lock on the job row in `reserve`; the concurrent cap test goes red with a total above the cap.

Mutation for A4: map an unknown price to zero; the unknown price test goes red.

Mutation for A5: let `findSettledSuccess` return any `settled` row; the test goes red because the unit whose first attempt ended with an error is never attempted again.

Mutation for A6: derive the call id from the text of the call; the equal-text test goes red with a unique violation on the second unit.

Mutation for A8: let `settle` accept a plain transaction; the surface test goes red.

## Must not

Add an UPDATE path to the ledger for any reason, including corrections: a correction is a new event. Compute cost anywhere outside this package. Catch the unique violation and continue as if the reservation succeeded. Put the text or a hash of the text of a call into its identity.

## Out of scope

Calling a provider or the engine (DT-022, DT-024). Applying a stage's policy to an attempt that has `reserved` and no `settled` (DT-024 for the engine stages, DT-068 for the paid stages). The fenced-write function and its stale-worker tests (DT-021, DT-057). Recording where a subject's text came from when it made no call (DT-024, DT-038). Price values (DT-022 owns the price table). Reports (DT-064).

## Open questions

- Length of the listing window after which an attempt is shown as `outcome_unknown`. Default: twice the longest provider timeout, a configuration value; a shorter window is right if the on-call view shows attempts that are still in flight too rarely to matter.
- Whether engine calls, which cost time and no money, count against the cap. Default: they are recorded with a cost of zero and a character count, and the cap applies to money only; this changes if a hosted engine with a price is switched on (DT-025).
