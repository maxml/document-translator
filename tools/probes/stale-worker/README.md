# Probe: stale-worker

Measures what stops a worker that was paused past its item's expiry from writing or completing after another worker took the item. The ledger is keyed on job, subject, stage, attempt and event, so a stale worker writes under its own attempt number and no unique key refuses it. Feeds records 0004 and 0011.

Rerun: `tools/probes/stale-worker/run.sh` (fence on and fence off, committed output `output/run-output.txt`) and `tools/probes/stale-worker/run.sh --parts` (prelude and five rows, committed output `output/parts-output.txt`). Needs Node 24, npm, Docker. The script starts its own PostgreSQL container and stops it by the recorded id; worker processes are children that are signalled only through the pid and start time recorded at spawn.

Versions: pg-boss 12.41.0, pg 8.23.1, Prisma 7.10.1, image `postgres:19`.

## The fence

Every durable write of the handler runs in a Prisma transaction. The fence has three parts that the probe removes in combinations:

- lock: the transaction first runs `select state, retry_count from pgboss.job ... for update` on the queue's row for the item;
- check: the transaction requires state `active` and the retry count this worker fetched, otherwise it refuses with `stale_attempt` naming both attempts;
- count: completion uses the attempt form of `complete` and requires exactly one affected row, otherwise it refuses with `complete_not_applied`.

The handler writes `reserved`, makes a simulated external call, writes `settled` (the write in the middle) and completes at the end. Both the mid-handler write and the completing write go through the fence.

## Situations

- S1: worker A is stopped with SIGSTOP after its external call, the item expires, worker B fetches it at the next attempt and completes it, then A resumes.
- S2: the same, but B has fetched and is still running when A resumes.
- I (interleaved): A is stopped inside its write transaction after the fence's read. B polls for 14 seconds; with the lock held it cannot take the item, without it B takes the item, calls the external service and writes its own `settled`.

## Prelude (`--parts` only)

Situation S2 with the attempt form of `complete` and no other check, and again with the bare id form: the attempt form affects 0 rows and leaves the item active at B's attempt; the bare id form affects 1 row and completes B's attempt. This shows the library's own predicate, read in `node_modules/pg-boss/dist/plans.js`, function `completeJobsUpdate` (see the queue-transaction probe, section D).

## Rows

Each row runs S1, S2 and I with the parts shown and prints the assertions that held (PASS) and failed (RED). A row is red when at least one assertion failed. The rows and the colours seen are in `output/parts-output.txt`; the expected colour is printed next to the seen one and a difference is printed as `DIFFERENT FROM EXPECTED` (it is a finding, the run still exits 0).

The fifth row (count removed alone) is green because under the lock the check and the affected-row count test the same row version at completion; it is labelled `second fence`. The probe does not claim that the count is pinned by a single mutation.

## Limits of what was measured

- One stale worker and one replacement worker; not more than two workers.
- The assertion `at most one settled row at the end` replaced an earlier assertion that the item ends completed: in the interleaved situation with the fence on, the item can return to `retry` after the stale worker's write because it outlived its expiry. The end state is printed as a fact.
- Heartbeat expiry and the privileges of the application role on the queue schema are in the queue-heartbeat and queue-transaction probes.
- Timings come from a loaded shared host.
