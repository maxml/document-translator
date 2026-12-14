---
id: DT-104
title: Make the queue probes prove what record 0004 says, and correct the record where they do not
status: proposed
priority: P1
size: M
risk: high
epic: EP-09
depends_on: [DT-002, DT-103]
owns: [tools/probes/stale-worker/**, tools/probes/queue-transaction/**, docs/adr/0004-pg-boss-job-queue.md, docs/decisions/DT-104.md, docs/prompts/DT-104.md]
must_not_touch: [packages/queue/**, apps/worker/**]
---
## Goal

Every claim of record 0004 about double billing, grants and stale workers rests on a run that would turn red if the claim were false.

## Context

Found in the review of pull request #4 (DT-002).

- Stale worker, fence on, interleaved case: the committed output ends `{"state":"retry","events":["reserved@0","settled@0"]}` and is marked PASS. Worker A holds the row lock past expiry, so its `settled@0` commits; the item then expires to `retry` and will be delivered again at attempt 1 under a different ledger key, so nothing stops a second external call and a second `settled`. The snapshot is taken before that redelivery, and the end-state assertion was turned into a non-assertion. Record 0004 says settle and completion commit together and that the fence refuses the stale worker; in this case it did not.
- `tools/probes/stale-worker/parts.mjs` colours a row red on any failed assertion, including the catch-all `scenario ran to the end` recorded on a timeout or exception. Rows R1 to R4 can therefore read "red, as expected" because a worker never started, not because of the failure each row is meant to show.
- `tools/probes/queue-transaction/ladder.mjs` records `start=ok` in rungs 2 and 3 while the library reports `permission denied for table instance` through its `error` event. Record 0004 quotes that rung-3 row as measured.
- `queue-transaction/run.sh` applies `pgboss-grants.sql` on top of the rung-4 grants the ladder leaves in place, so the file is never tested alone, and its `alter default privileges` line never runs because every queue exists before it. That is the recipe DT-021 copies.
- Record 0004 line 17 says the starting workspace "ships BullMQ on Redis wired"; line 15, the ticket and DT-021 say it was generated without a queue.

## Acceptance

A1. The interleaved fence-on scenario runs through the redelivery and passes only when the whole run makes one external call and writes one `settled` across all attempts; on the current code it is red, and record 0004 states what that means for double billing. → command: `tools/probes/stale-worker/run.sh` and its committed output shows the scenario with its real verdict
A2. Each of the rows R1 to R4 is coloured by the one assertion the row exists to show, and a scenario that did not run to the end prints `did not run`. → test: `tools/probes/stale-worker/output.spec.mjs::rows are coloured by their own assertion`
A3. A step of the grant ladder during which the library emits an `error` event is recorded as denied, and the rung rows in record 0004 are re-quoted from the new run. → command: `tools/probes/queue-transaction/run.sh` and the committed output has no `start=ok` next to a `permission denied` of the same rung
A4. `pgboss-grants.sql` is applied alone after the ladder's grants are revoked, and a queue created by the migrator after the grants is usable by the application role. → command: `tools/probes/queue-transaction/run.sh` exits 0, and exits non-zero when `delete` is removed from the file
A5. Record 0004 says one thing about where the workspace started, and every number it quotes from these probes matches the committed output. → command: `node tools/adr/check.mjs --compare-output docs/adr/0004-pg-boss-job-queue.md` reports no difference

## Test plan

The probes need Docker and are run by hand; their output is committed. A4 has its own mutation stated in the item. A5 runs after DT-103, whose comparison checks text and tolerance.

## Must not

- Must not loosen an assertion to make a row match the record; the record follows the run.
