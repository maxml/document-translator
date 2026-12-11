---
status: accepted
deciders: the project author
date: 2026-12-11
confidence: medium
---
# 0011 Ledger: an append-only table and a memo table in PostgreSQL
## Context and problem statement
Every external call to a translation engine or language model leaves a ledger row before it is made and after it returns, with the aim of avoiding a second payment on retry and enforcing a per-document cost cap. The question is where the ledger lives and what stops it being rewritten.
Data access uses Prisma 7.10.1 (registry read 2026-12-11), the library the product uses, as recorded in record 0005.
The queue is described in record 0004. The event store was not run.
## Decision drivers
- The application role cannot rewrite or remove a row.
- The ledger row commits or rolls back with the unit of work.
- A retry after a crash does not pay twice.
- Open reservations can be found.
- Concurrent writers do not corrupt the ledger.
## Considered options
- An append-only ledger and a memo table in the application PostgreSQL.
- A JSON lines file.
- An event store.
## Decision outcome
Chosen option: an append-only ledger and a memo table in PostgreSQL, because Q1 and Q10 show that the database refuses an application-role rewrite that the file account can make, and Q8 shows file and database transaction divergence.
### Consequences
- Good, the role grants make UPDATE, DELETE and TRUNCATE impossible for the application role (Q1).
- Good, a settled call is answered from memo with no external call (Q7).
- Bad, the migrator and the database owner are not constrained (Q2).
- Bad, outcome unknown remains a policy decision with residual billing risk (Q5, Q6).
- Bad, the table grows without bound (D3).
### Measured rows for the choice
- Q1 Append-only ledger and memo table in PostgreSQL: `app role INSERT: ok`; `app role SELECT: 1 row`; `refusals: 3`; `row after the refusals: {"event":"reserved","rows":1}`; `application role privileges on ledger: {"SELECT":true,"INSERT":true,"UPDATE":false,"DELETE":false,"TRUNCATE":false,"REFERENCES":false,"TRIGGER":false}`
- Q3 Append-only ledger and memo table in PostgreSQL: `same call and event twice: P2002`; `same call at the next attempt: inserted`
- Q4 Append-only ledger and memo table in PostgreSQL: `C1 crash before anything was recorded, then a retry: {"outcome":"settled","external calls":1,"open reservations":[]}`
- Q7 Append-only ledger and memo table in PostgreSQL: `C4 the same request again after it settled: {"outcome":"memo hit","first outcome":"settled","external calls":1,"open reservations":[]}`
- Q8 Append-only ledger and memo table in PostgreSQL: `J1 after the failed unit of work: {"file lines":1,"database rows":0,"diverged":true}`
- Q10 Append-only ledger and memo table in PostgreSQL: `J3 an old line rewritten by the account that writes the file: {"succeeded":true}`
### Measured rows against the choice
- Q2 Append-only ledger and memo table in PostgreSQL: `owner UPDATE: succeeded, 1 row`; `owner DELETE: succeeded, 1 row`; `append-only holds for: the application role only; the migrator role is not constrained by the grants`
- Q5 Append-only ledger and memo table in PostgreSQL: `C2 crash after the external call, retry calls again: {"outcome":"settled","first attempt":"crashed after the call","external calls":2,"open reservations":[0]}`
- Q6 Append-only ledger and memo table in PostgreSQL: `C3 crash after the external call, retry flags the call: {"outcome":"outcome unknown, not called again","retry outcome":"outcome unknown, not called again","external calls":1,"open reservations":[0]}`
- Q9 JSON lines file: `J2 two writers, 2000 lines each: {"lines":4000,"parse errors":0,"writer 0":2000,"writer 1":2000}`
### Exposure to differences not measured
- D1: exposed (no); ticket: DT-018; event store optimistic concurrency per stream and projections were not run.
- D2: exposed (yes); ticket: DT-018; the budget cap check under concurrent reservations of one job was not run.
- D3: exposed (yes); ticket: DT-064; ledger growth without bound and partitioning were not measured.
- D4: exposed (yes); ticket: DT-061; write latency and throughput of the ledger table were not measured.
- D5: exposed (no); ticket: DT-018; JSON lines across separate processes, network file systems and lines larger than a page were not measured.
- D6: exposed (yes); ticket: DT-029; memo table keying beyond the exact repeat in C4 was not measured.
### App role
The application role holds INSERT and SELECT on the ledger and nothing else, as shown by the Q1 privileges row. UPDATE, DELETE and TRUNCATE are each refused, with three refusals in Q1. The append-only guarantee holds for the application role only (Q2).
~~~
refused UPDATE: code P2010:  Invalid `prisma.$executeRawUnsafe()` invocation: Raw query failed. Code: `42501
refused DELETE: code P2010:  Invalid `prisma.$executeRawUnsafe()` invocation: Raw query failed. Code: `42501
refused TRUNCATE: code P2010:  Invalid `prisma.$executeRawUnsafe()` invocation: Raw query failed. Code: `42501
~~~
The refusals carry PostgreSQL code 42501, insufficient privilege.
### Call identity
A call is identified by job, subject, stage and attempt number, and a row adds the event reserved, settled, failed or unknown. The unique key is job, subject, stage, attempt and event (Q3), so two attempts of one call do not collide on that key. A stale worker writing under its own attempt is not stopped by the key; that is the fence of record 0004.
### Outcome unknown
When a call was reserved and never settled, nothing in the database says whether the external service charged for it, and a row stays in the view of open reservations.
C2 shows the policy "call again": two external calls and an open reservation at attempt 0, so the service may be billed twice. C3 shows the policy "flag and stop": one call and an unresolved unit whose outcome is unknown.
Which policy applies is decided by the stage of the call: engine stages resend, while paid stages apply the outcome-unknown rule (tickets DT-021, DT-022, DT-068, DT-024).
## Pros and cons of the options
### Append-only ledger and memo table in PostgreSQL
- Good, the application role cannot update, delete or truncate ledger rows (Q1).
- Bad, the migrator and database owner can still change rows (Q2).
### JSON lines file
- Good, two writers left 4000 intact lines with 0 parse errors in the measured local-file test (Q9).
- Bad, a failed unit of work can leave a file line without a database row (Q8).
- Rejected because: Q8 shows file and database transaction divergence, and Q10 shows the account that writes the file can rewrite an old line.
### Event store
- Good, it offers optimistic concurrency per stream.
- Bad, it requires a second query model and a second store that cannot take part in the unit of work transaction, and a cost report needs a projection.
- Rejected because: a second store and query model cannot join the unit of work transaction, and a cost report needs a projection.
## Questions asked and results
| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Application role permissions | Append-only ledger and memo table in PostgreSQL | `app role INSERT: ok`; `app role SELECT: 1 row`; `refusals: 3`; `row after the refusals: {"event":"reserved","rows":1}`; `application role privileges on ledger: {"SELECT":true,"INSERT":true,"UPDATE":false,"DELETE":false,"TRUNCATE":false,"REFERENCES":false,"TRIGGER":false}` | run-output.txt:app role INSERT; run-output.txt:app role SELECT; run-output.txt:refusals:; run-output.txt:application role privileges on ledger |
| Q2 Owner role writes | Append-only ledger and memo table in PostgreSQL | `owner UPDATE: succeeded, 1 row`; `owner DELETE: succeeded, 1 row`; `append-only holds for: the application role only; the migrator role is not constrained by the grants` | run-output.txt:owner UPDATE; run-output.txt:owner DELETE; run-output.txt:append-only holds for |
| Q3 Call identity key | Append-only ledger and memo table in PostgreSQL | `same call and event twice: P2002`; `same call at the next attempt: inserted` | run-output.txt:same call and event twice; run-output.txt:same call at the next attempt |
| Q4 Crash before recording, then retry | Append-only ledger and memo table in PostgreSQL | `C1 crash before anything was recorded, then a retry: {"outcome":"settled","external calls":1,"open reservations":[]}` | run-output.txt:C1 crash before anything was recorded |
| Q5 Crash after external call, retry calls again | Append-only ledger and memo table in PostgreSQL | `C2 crash after the external call, retry calls again: {"outcome":"settled","first attempt":"crashed after the call","external calls":2,"open reservations":[0]}` | run-output.txt:C2 crash after the external call |
| Q6 Crash after external call, retry flags the call | Append-only ledger and memo table in PostgreSQL | `C3 crash after the external call, retry flags the call: {"outcome":"outcome unknown, not called again","retry outcome":"outcome unknown, not called again","external calls":1,"open reservations":[0]}` | run-output.txt:C3 crash after the external call |
| Q7 Request repeated after settlement | Append-only ledger and memo table in PostgreSQL | `C4 the same request again after it settled: {"outcome":"memo hit","first outcome":"settled","external calls":1,"open reservations":[]}` | run-output.txt:C4 the same request again |
| Q8 Failed unit of work | JSON lines file | `J1 after the failed unit of work: {"file lines":1,"database rows":0,"diverged":true}` | run-output.txt:J1 after the failed unit of work |
| Q9 Two file writers | JSON lines file | `J2 two writers, 2000 lines each: {"lines":4000,"parse errors":0,"writer 0":2000,"writer 1":2000}` | run-output.txt:J2 two writers |
| Q10 Old file line rewrite | JSON lines file | `J3 an old line rewritten by the account that writes the file: {"succeeded":true}` | run-output.txt:J3 an old line rewritten |
| Q11 Open reservations scan | JSON lines file | `J4 open reservations found by a full scan of the file: 1` | run-output.txt:J4 open reservations found |
## Not tested
The event store; the cap check under concurrent reservations; growth and partitioning; latency and throughput; other PostgreSQL versions; JSON lines across processes or on a network file system; the migrator being constrained by a trigger; timing. Section C's J2 used two threads of one process on a local file system.
## Known differences not measured
- D1: The event store's optimistic concurrency per stream and projections were not run.
- D2: The cap check under concurrent reservations of one job was not run.
- D3: Ledger growth without bound and partitioning were not measured.
- D4: Write latency and throughput of the ledger table were not measured.
- D5: JSON lines across separate processes, network file systems and lines larger than a page were not measured.
- D6: Memo table keying beyond the exact repeat in C4 was not measured.
## Reproduce
The probe directory is tools/probes/ledger and the command is tools/probes/ledger/run.sh. The committed output is in its output/ folder. The run needs Node, npm and Docker. The registry read 2026-12-11 is recorded in the Versions line.
## Links
Queue decision record 0004; data access decision record 0005; tickets DT-018, DT-021, DT-022, DT-024, DT-029, DT-061, DT-064 and DT-068.
