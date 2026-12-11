---
status: accepted
deciders: the project author
date: 2026-12-11
confidence: medium
---
# 0004 Job queue: pg-boss on PostgreSQL

## Context and problem statement

A document is split into units. Each unit goes to a translation engine or a language model, which is slow, costs money and can fail.

Reviewers kill and restart the containers during a run, so a unit held by a killed worker must come back, and a unit already paid for must not be paid for again.

The workspace this project began from was generated without a queue, so the stack has no Redis and no BullMQ and the queue is added by this project. This is a fact about the stack and not a reason for the choice.

The workspace this project began from ships BullMQ on Redis wired. This is a fact and not a reason for the choice.

Data access is Prisma, the library the product uses (record 0005). The ledger design is record 0011.

Versions: pg-boss 12.41.0 (registry read 2026-12-11), Graphile Worker 0.18.1 (registry read 2026-12-11), BullMQ 6.7.13 (registry read 2026-12-11), pg 8.23.1 (registry read 2026-12-11), Prisma 7.10.1 (registry read 2026-12-11).

Six options were considered. Only pg-boss was run. The other five were not run: the hand-written table, Graphile Worker, BullMQ on Redis, the message broker and the workflow engine.

## Decision drivers

- A unit of a killed worker returns within a bounded time.
- Enqueue and completion commit in one transaction with the ledger row.
- A worker that was paused past expiry cannot write or complete after another worker took the item.
- The application role holds the least privileges on the queue schema.
- Fewest services in the compose file.
- Least queue code owned by us.

## Considered options

- pg-boss 12.41.0 on the application PostgreSQL (registry read 2026-12-11)
- A hand-written table claimed with `SELECT ... FOR UPDATE SKIP LOCKED` and a lease
- Graphile Worker 0.18.1 (registry read 2026-12-11)
- BullMQ 6.7.13 on Redis (registry read 2026-12-11)
- A message broker
- A workflow engine

## Decision outcome

Chosen option: pg-boss on the application PostgreSQL, because it is the one option run against our questions, and in that run the item and the ledger row committed or rolled back together, an item came back after a kill, and the library's completion predicate shows a stale attempt on which our fence runs. The other five options were not run, so this is not a measured ranking.

- Deciding difference, Q1 and Q5: the item and the ledger row commit or roll back together, and the item is delivered again after a kill, both measured for pg-boss and not run for the other five.
- Deciding difference, Q6 and Q8: the stale attempt is visible in the library's predicate and the fence runs on it.
- What would make us revisit: a measured cost of the row lock under load, or the heartbeat failing to hold a live handler, or a need the library cannot meet without forking.

### Consequences

- Good, one transaction for job and ledger row (Q1).
- Good, an item returns after a kill (Q5).
- Good, a live handler is not delivered twice with the heartbeat (Q14).
- Bad, the fence is code we own, because the library reports a stale attempt as 0 rows and raises nothing (Q7).
- Bad, the application role needs insert, update and delete on the queue tables (Q3).
- Bad, schema pgboss gets a second owner and migration is run by a separate migrator role; the start as the application role said ok only because the schema was already at the library's current version and needed no DDL, so it does not show that the application role could migrate an older schema (Q4).
- Bad, the Prisma default transaction timeout needs raising (Q2).
- Bad, return time after a kill is bounded by the window and is not immediate (Q15).

### Measured rows for the choice

- Q1: `T1 send and reserve, then roll back: {"jobs":{},"ledger":[]}`; `T2 same, commit: {"jobs":{"created":1},"ledger":["reserved@0"]}`; `T3 settle and complete, then roll back: {"jobs":{"active":1},"ledger":["reserved@0"]}`; `T4 same, commit: {"jobs":{"completed":1},"ledger":["reserved@0","settled@0"]}`; `T6 error code: P2002`; `T6 jobs before and after: {"before":1,"after":1}`.
- Q5: `deliveries: 2`; `completions: 1`; `seconds until delivered again: 5.3`, with queue expiry 5 s and supervision every second.
- Q6: `attempt form adds a retry_count filter: yes`; `bare id form filters on the active state only: yes`.
- Q8: `fence on: {"pass":14,"red":0}`; `fence off: {"pass":5,"red":9}`; `verdict: fence on is green and fence off is red`.
- Q14: `deliveries: 1`; `handlers finished: 1`, with a handler of 30 seconds against a window of 10 seconds; with HEARTBEAT=off the run gave `deliveries: 3`.

### Measured rows against the choice

- Q2: `T5 default options, 7 s transaction: failed P2028`; `T5 timeout 15000 ms, 7 s transaction: committed`. A 7 s transaction fails with the default timeout.
- Q3: `first rung where every operation is ok: 4 (plus delete on tables)`; `rung 3 (plus insert and update on tables): start=ok send=ok fetch=ok touch=ok complete=ok fail=denied(permission denied for table job_common)`; `rung 4 (plus delete on tables): start=ok send=ok fetch=ok touch=ok complete=ok fail=ok`; `application role CREATE on schema pgboss: false`. The application role needs insert, update and delete on the queue tables.
- Q4: `start as application role with migration on: ok`. Limit: it says ok because the schema was already at the library's current version and needed no DDL; it does not show that the application role could migrate an older schema, so migration is run by a separate migrator role.
- Q7: `prelude: {"pass":4,"red":0}`. The attempt form affected 0 rows and raised nothing, and the bare id form affected 1 row and completed the other worker's attempt, so the library reports a stale attempt as 0 rows and the fence is code we own.
- Q15: `seconds until delivered again: 9.5` with heartbeat on and `seconds until delivered again: 10.5` with heartbeat off, so return time is bounded by the window.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-057; a hand-written table: we own the reaper, retry with backoff, dead letters and graceful shutdown
- D2: exposed (yes); ticket: DT-021; Graphile Worker: how it joins a caller's transaction, its API and release cadence were not read against our questions
- D3: exposed (no); ticket: DT-061; BullMQ on Redis: an extra service and a second store, so an enqueue and a ledger row cannot be one transaction (reasoned, not run)
- D4: exposed (no); ticket: DT-021; a message broker: routing and fan-out features, and no queryable per-item state in our database (reasoned, not run)
- D5: exposed (no); ticket: DT-057; a workflow engine: durable timers and history, at the price of a server, its store and its programming model (not run)
- D6: exposed (yes); ticket: DT-061; polling and retention load on PostgreSQL and table growth not measured
- D7: exposed (yes); ticket: DT-057; cost of the row lock under load and the application role running the supervisor not measured

### Guarantee

The queue delivers at least once. In the Q5 run the item was delivered twice and completed once: `deliveries: 2`; `completions: 1`.

In the Q14 run the live handler was delivered once with the heartbeat on (`deliveries: 1`), and three times with HEARTBEAT=off (`deliveries: 3`).

A unit can therefore be delivered more than once, so exactly-once effects come from the fence and the ledger and not from the queue.

### Double billing

A retried unit is free of double billing because of three things working together.

- (1) The ledger key is the call identity (job, subject, stage, attempt, event), so a settled call is found and not sent again (record 0011).
- (2) Settle and completion commit or roll back together (Q1): `T3 settle and complete, then roll back: {"jobs":{"active":1},"ledger":["reserved@0"]}`; `T4 same, commit: {"jobs":{"completed":1},"ledger":["reserved@0","settled@0"]}`.
- (3) A stale worker is refused by the fence (Q8): `fence on: {"pass":14,"red":0}` against `fence off: {"pass":5,"red":9}`.

What remains: a call reserved and never settled is the outcome-unknown case of record 0011, and this record does not remove it.

### Kill return time

Q5, with queue expiry 5 s and supervision every second: `seconds until delivered again: 5.3`.

Q15, worker killed with SIGKILL, heartbeat on: `seconds until delivered again: 9.5`; heartbeat off: `seconds until delivered again: 10.5`.

The return time is bounded by the expiry window, or by the heartbeat window when the heartbeat is on, plus the supervisor interval.

These figures come from one run on a loaded host and a rerun is accepted within 5 seconds of a quoted time.

### Fence parts

The fence as run: every durable write of a handler happens in a transaction that locks the queue's row for the item and requires state active and the retry count this worker fetched, and it refuses with stale_attempt naming both attempts. Completion uses the attempt form of the library's complete and requires exactly one affected row.

The library never raises for a stale attempt; the caller must read the affected-row count.

What each row removes: the lock is `select state, retry_count from pgboss.job ... for update` on the queue's row; the check requires state active and the retry count this worker fetched, else it refuses with stale_attempt naming both attempts; the count requires exactly one affected row of the attempt form of complete.

The five rows printed by `tools/probes/stale-worker/run.sh --parts`, verbatim:

~~~
row R1: check and affected-row count removed together | check=off lock=on count=off | 9 pass, 5 red | red | expected red | as expected
row R2: lock and affected-row count removed together | check=on lock=off count=off | 10 pass, 4 red | red | expected red | as expected
row R3: check removed alone | check=off lock=on count=on | 9 pass, 5 red | red | expected red | as expected
row R4: lock removed alone | check=on lock=off count=on | 10 pass, 4 red | red | expected red | as expected
row R5: affected-row count removed alone | check=on lock=on count=off | 14 pass, 0 red | green (second fence) | expected green | as expected
~~~

- R1 removes the check and the count together and is red: a second settled row appears in S1 and S2 and there is no stale_attempt refusal.
- R2 removes the lock and the count together and is red: in the interleaved case there were 2 deliveries and 2 external calls and a stale settled row committed, `["reserved@0","reserved@1","settled@1","settled@0"]`.
- R3 removes the check alone and is red: a mid-handler stale write committed and the refusal was complete_not_applied, lacking stale_attempt.
- R4 removes the lock alone and is red, with the red of R2 in the interleaved case.
- R5 removes the count alone and is green (second fence): under the lock the check and the count test one row version at completion, so the count is a second fence, and this record does not claim the count is pinned by one mutation.

### Both situations

Situation 1: the other worker already completed the item. With the fence on, the stale worker A is refused: `{"ev":"refused","role":"A","step":"settled","code":"stale_attempt","message":"stale_attempt: held attempt 0, queue row at attempt 1 (state completed)"}`.

Situation 2: the other worker fetched the item and is still running. With the fence on, the refusal row for S2 is the S1 row ending `(state active)`.

The fence on gave `{"pass":14,"red":0}` over S1, S2 and the interleaved case. The fence off gave `{"pass":5,"red":9}`, which is 9 red, and the S1 ledger ended `["reserved@0","reserved@1","settled@1","settled@0"]`: the stale worker A wrote settled at its own attempt 0 next to B's settled at attempt 1.

No unique key stops a stale worker, because the ledger key includes the attempt number and the stale worker writes under its own attempt.

### Library source

pg-boss 12.41.0 (registry read 2026-12-11), file node_modules/pg-boss/dist/plans.js, function completeJobsUpdate (lines 2711 to 2724) and function attemptFence (lines 2680 to 2683), read on 2026-12-11.

The attempt form filters on state active and on the retry count; the bare id form filters on the active state only.

These are the Q6 rows: `attempt form adds a retry_count filter: yes`; `bare id form filters on the active state only: yes`.

## Pros and cons of the options

### pg-boss on the application PostgreSQL

- Good, the item and the ledger row commit or roll back together (Q1), an item returns after a kill (Q5), and the completion predicate shows a stale attempt (Q6).
- Bad, the fence is code we own (Q7), the application role needs insert, update and delete on the queue tables (Q3), and migration needs a separate role (Q4).

### A hand-written table with a lease

- Good, no library and no extra service, since it would live in the application PostgreSQL (reasoned, not run).
- Bad, we own the reaper, retry with backoff, dead letters and graceful shutdown (D1).
- Rejected because: it puts the most queue code in our hands, against the driver of least queue code owned by us, and it was not run.

### Graphile Worker

- Good, a library rather than code we write; it was not run, so no further strength is claimed.
- Bad, how it joins a caller's transaction, its API and release cadence were not read against our questions (D2).
- Rejected because: none of the drivers could be confirmed for it, since it was not run and not read against our questions.

### BullMQ on Redis

- Good, possible higher throughput and a dashboard ecosystem, not measured (D3).
- Bad, an extra service and a second store, so an enqueue and a ledger row cannot be one transaction (reasoned, not run).
- Rejected because: it fails the drivers of fewest services and of one transaction with the ledger row, by reasoning and not by a run; its being wired in the starting workspace is not a reason either way.

### A message broker

- Good, routing and fan-out features (D4).
- Bad, an extra service and no queryable per-item state in our database (reasoned, not run).
- Rejected because: it adds a service against the driver of fewest services and keeps no per-item state we can query beside the ledger row, by reasoning and not by a run.

### A workflow engine

- Good, durable timers and history (D5).
- Bad, it costs a server, its store and its programming model (not run).
- Rejected because: the server and its store go against the driver of fewest services, and its programming model is more than the queue we need, and it was not run.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Do a job and a ledger row commit or roll back together (probe queue-transaction, section B) | pg-boss | `T1 send and reserve, then roll back: {"jobs":{},"ledger":[]}`; `T2 same, commit: {"jobs":{"created":1},"ledger":["reserved@0"]}`; `T3 settle and complete, then roll back: {"jobs":{"active":1},"ledger":["reserved@0"]}`; `T4 same, commit: {"jobs":{"completed":1},"ledger":["reserved@0","settled@0"]}`; `T6 error code: P2002`; `T6 jobs before and after: {"before":1,"after":1}` | queue-transaction/run-output.txt:T1 send and reserve; queue-transaction/run-output.txt:T2 same, commit; queue-transaction/run-output.txt:T3 settle and complete, then roll back; queue-transaction/run-output.txt:T4 same, commit; queue-transaction/run-output.txt:T6 error code; queue-transaction/run-output.txt:T6 jobs before and after |
| Q2 Does a 7 s Prisma interactive transaction survive the default timeout | pg-boss | `T5 default options, 7 s transaction: failed P2028`; `T5 timeout 15000 ms, 7 s transaction: committed` | queue-transaction/run-output.txt:T5 default options; queue-transaction/run-output.txt:T5 timeout 15000 ms |
| Q3 Which privileges does the application role need on the queue schema with the library migration switched off (section A) | pg-boss | `first rung where every operation is ok: 4 (plus delete on tables)`; `rung 3 (plus insert and update on tables): start=ok send=ok fetch=ok touch=ok complete=ok fail=denied(permission denied for table job_common)`; `rung 4 (plus delete on tables): start=ok send=ok fetch=ok touch=ok complete=ok fail=ok`; `application role CREATE on schema pgboss: false` | queue-transaction/run-output.txt:first rung where every operation is ok; queue-transaction/run-output.txt:rung 3 (plus insert; queue-transaction/run-output.txt:rung 4 (plus delete; queue-transaction/run-output.txt:application role CREATE on schema |
| Q4 Can the application role start the library with migration on | pg-boss | `start as application role with migration on: ok`; limit: it says ok because the schema was already at the library's current version and needed no DDL; it does not show that the application role could migrate an older schema, so migration is run by a separate migrator role | queue-transaction/run-output.txt:start as application role with migration on |
| Q5 Is an item delivered again after a worker never completes it (section C; queue expiry 5 s, supervision every second) | pg-boss | `deliveries: 2`; `completions: 1`; `seconds until delivered again: 5.3` | queue-transaction/run-output.txt:deliveries: ; queue-transaction/run-output.txt:completions: ; queue-transaction/run-output.txt:seconds until delivered again |
| Q6 Where does the library write the completion predicates (section D; function completeJobsUpdate and function attemptFence in plans.js) | pg-boss | `attempt form adds a retry_count filter: yes`; `bare id form filters on the active state only: yes` | queue-transaction/run-output.txt:attempt form adds; queue-transaction/run-output.txt:bare id form filters |
| Q7 Does the attempt form of complete alone refuse a stale worker (prelude of the stale-worker run, second situation) | pg-boss | `prelude: {"pass":4,"red":0}`; the attempt form affected 0 rows and the item stayed active at the other worker's attempt; the bare id form affected 1 row and completed the other worker's attempt | stale-worker/parts-output.txt:21-25 |
| Q8 Does the full fence refuse a stale worker, on and then off (stale-worker run.sh) | pg-boss | `fence on: {"pass":14,"red":0}`; `fence off: {"pass":5,"red":9}`; `verdict: fence on is green and fence off is red` | stale-worker/run-output.txt:fence on:; stale-worker/run-output.txt:fence off:; stale-worker/run-output.txt:verdict: |
| Q9 R1 check and affected-row count removed together (check=off lock=on count=off) | pg-boss | `9 pass, 5 red`; `red` | stale-worker/parts-output.txt:row R1: |
| Q10 R2 lock and affected-row count removed together (check=on lock=off count=off) | pg-boss | `10 pass, 4 red`; `red` | stale-worker/parts-output.txt:row R2: |
| Q11 R3 check removed alone (check=off lock=on count=on) | pg-boss | `9 pass, 5 red`; `red` | stale-worker/parts-output.txt:row R3: |
| Q12 R4 lock removed alone (check=on lock=off count=on) | pg-boss | `10 pass, 4 red`; `red` | stale-worker/parts-output.txt:row R4: |
| Q13 R5 affected-row count removed alone (check=on lock=on count=off) | pg-boss | `14 pass, 0 red`; `green (second fence)` | stale-worker/parts-output.txt:row R5: |
| Q14 Does a live handler longer than the window stay with its worker (probe queue-heartbeat; window 10 seconds, handler 30 seconds, heartbeatSeconds 10, expireInSeconds 600) | pg-boss | `deliveries: 1`; `handlers finished: 1`; with HEARTBEAT=off, queue with expireInSeconds 10 only, output/mutation-heartbeat-off.txt: `deliveries: 3`; `FAIL: the live handler was delivered 3 times`, and the run exits non-zero | queue-heartbeat/run-output.txt:deliveries: ; queue-heartbeat/run-output.txt:handlers finished: ; queue-heartbeat/mutation-heartbeat-off.txt:deliveries: ; queue-heartbeat/mutation-heartbeat-off.txt:queue options; queue-heartbeat/mutation-heartbeat-off.txt:FAIL: |
| Q15 How long until an item is delivered again after a kill | pg-boss | `worker killed with: SIGKILL`; heartbeat on `seconds until delivered again: 9.5`; heartbeat off `seconds until delivered again: 10.5`; Q5 gave `seconds until delivered again: 5.3` with a five second expiry; tolerance five seconds | queue-heartbeat/run-output.txt:worker killed with; queue-heartbeat/run-output.txt:seconds until delivered again; queue-heartbeat/mutation-heartbeat-off.txt:seconds until delivered again; queue-transaction/run-output.txt:seconds until delivered again |

## Not tested

- The five unrun options: the hand-written table, Graphile Worker, BullMQ on Redis, the message broker and the workflow engine were not run.
- PostgreSQL versions other than the image used.
- Load on the queue.
- A connection lost during commit.
- A network partition or a paused host as the cause of expiry, beyond the stale-worker run.
- More than two workers.
- The supervisor running as the application role.
- The application role migrating an older schema (the Q4 ok came from a schema already at the library's current version).
- A handler running minutes.

## Known differences not measured

- D1: hand-written table: we own the reaper, retry with backoff, dead letters and graceful shutdown.
- D2: Graphile Worker: how it joins a caller's transaction, its API and release cadence were not read against our questions.
- D3: BullMQ on Redis: an extra service and a second store, so an enqueue and a ledger row cannot be one transaction (reasoned, not run); possible higher throughput and a dashboard ecosystem were not measured.
- D4: message broker: routing and fan-out features, and no queryable per-item state in our database (reasoned, not run).
- D5: workflow engine: durable timers and history, at the price of a server, its store and its programming model (not run).
- D6: pg-boss under load: polling and retention load on PostgreSQL and table growth were not measured.
- D7: the cost of the row lock under load and the application role running the supervisor were not measured.

## Reproduce

Three probe directories hold the runs behind the rows above: `tools/probes/queue-transaction`, `tools/probes/stale-worker` and `tools/probes/queue-heartbeat`.

- Run `tools/probes/queue-transaction/run.sh`
- Run `tools/probes/stale-worker/run.sh`
- Run `tools/probes/stale-worker/run.sh --parts`
- Run `tools/probes/queue-heartbeat/run.sh`

The committed output is in each directory's output/ folder.

Timings come from a shared loaded host, and a rerun is accepted within 5 seconds of a quoted time.

The run needs Node, npm and Docker.

Package versions were taken from the registry: registry read 2026-12-11.

## Links

- Record 0005, data access with Prisma
- Record 0011, ledger design
