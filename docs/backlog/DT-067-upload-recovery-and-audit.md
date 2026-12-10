---
id: DT-067
title: Recover uploads after a kill and keep the audit trail readable
status: proposed
priority: P0
size: M
risk: high
epic: EP-06
depends_on: [DT-050, DT-057]
owns: [packages/quarantine/src/recovery/**, packages/quarantine/src/audit/**, apps/api/src/upload-reaper/**, tools/e2e/quarantine/**, docs/decisions/DT-067.md, docs/prompts/DT-067.md]
must_not_touch: [packages/scanner/**, packages/file-checks/**, packages/queue/**]
---
## Goal

After a kill at any moment of an upload's life, every open upload is closed by the process that owns that part of its life, an upload that is still arriving is never touched, a rejection that was interrupted is finished with its consequence for the account, and what happened to every rejected upload can be read back.

## Context

The brief kills containers during work and expects that nothing hangs and nothing is silently lost. For uploads the dangerous loss is a verdict: if a malicious file is deleted and the process dies before the rejection is written, a recovery that simply abandons the upload lets the uploader escape the block that DECISIONS.md, "Accounts in the first version" requires.

Recovery follows ownership. Rows in `receiving` belong to the API process, which holds the socket. DT-050 gives such a row `lease_until` and renews it while bytes arrive. This ticket adds the reaper, `apps/api/src/upload-reaper/`, discovered by the generated barrel as an API module: it runs once when the API starts and then at a fixed interval, and it closes a `receiving` row only when its lease has lapsed. A lapsed lease means that no request is streaming into the row: the process that held it died, or the client stopped sending for longer than the lease. A row with a live lease is never touched, by this or any other process, so a restart of the worker cannot abandon an upload that the API is still receiving, and a kill of the API alone is cleaned up without any worker restart.

Rows past `receiving` belong to the `inspect-upload` queue item of DT-050. A kill during inspection is recovered by the queue: the item is delivered again (DT-057 A1), and the handler reads the row and continues from the step it names. DT-050 commits the verdict before it deletes anything, so a delivery that finds a stored malicious verdict completes the rejection. Nothing sweeps `inspecting` rows at worker start.

One case is left to neither: an item that ends dead at the delivery cap (DT-057 A5) while its row is still open. The reaper closes those rows too, and only those: a row whose item is queued or held by a delivery is not touched.

The lease length, the renew interval and the reaper interval are read from `packages/config/src/slices/deadlines.ts`; the relation between them (two renewals fit inside one lease, and the reaper interval is not longer than the lease) is checked with every other relation by DT-057 A6.

The account action port is defined by DT-050 and implemented by DT-053. Until DT-053 lands the port has a recording stand-in, and the tests here assert the calls made to it.

The audit rows of rejected uploads are a durable record written by DT-050. The reader here is how the administrator view (DT-053) and the on-call view (DT-063) consume them.

## Acceptance

A1. When the API starts, and then at the configured interval, the system shall close every `receiving` row whose lease has lapsed, deleting its partial file and marking it `abandoned` with no penalty for the account, and shall leave a row with a live lease and its temporary file untouched. → test: apps/api/src/upload-reaper/reaper.int.spec.ts::a lapsed row is closed, a row that is still streaming is untouched and finishes, and a worker restart during a live upload changes nothing

A2. When an `inspect-upload` item is delivered again for a row whose stored verdict rejects, the system shall complete the rejection: delete any bytes that remain, write the `rejected` state and call the account action port in that transaction, so that a kill between the verdict write and the delete, and a kill between the delete and the state write, each end with the upload `rejected` and, for a malicious verdict, the port called exactly once. → test: packages/quarantine/src/recovery/malicious.int.spec.ts::an interrupted malicious rejection is completed by the next delivery and the port is called once

A3. When the reaper is killed half way and run again, when two reaper passes run at the same time, and when an item is delivered again after its rejection was completed, the system shall reach the same end state, with one audit row per rejected upload and one port call per malicious upload. → test: packages/quarantine/src/recovery/rerun.int.spec.ts::a repeated or concurrent recovery gives one audit row and one port call

A4. The system shall keep quarantined bytes and released bytes on separate volumes with separate mounts, and no API route shall return bytes of an upload that is not `released`. → test: packages/quarantine/src/recovery/isolation.int.spec.ts::no route serves quarantined bytes

A5. The system shall expose one reader that returns the audit rows and state history of rejected uploads, and the rows it returns after a process restart shall equal what was written. → test: packages/quarantine/src/audit/audit-reader.int.spec.ts::the audit reader returns the rejected upload after a restart

A6. If the `inspect-upload` item of an open upload has ended dead, then the system shall close the row in the next reaper pass, completing the rejection when a rejecting verdict is stored and otherwise marking it `abandoned` with code `checking_delayed` and no penalty, and it shall not touch a row whose item is queued or held by a delivery. → test: apps/api/src/upload-reaper/dead-item.int.spec.ts::a dead item with a malicious verdict ends rejected with one port call, a dead item with no verdict ends abandoned, and a held item is left alone

A7. When the API alone is killed with `docker compose kill api` during an upload and started again, and when the whole stack is killed during an inspection and started again, the system shall leave no upload row in a non-terminal state once the lease has lapsed and the item has been delivered again, no file on the quarantine volume without a row, and no inspection still running from before the kill. → command: `tools/e2e/quarantine/kill.sh` exits 0 and prints, for the run `api-only` and for the run `stack`, `open_rows=0 orphan_files=0 running_inspections=0`, with `worker_restarts=0` for the run `api-only`

## Test plan

Integration tests run against a real PostgreSQL and temporary directories, on Vitest, with scripted inspector verdicts.

A1 has four cases. A row whose lease is in the past is closed and its partial file is gone. A request that is streaming slowly while three reaper passes run keeps its row and its temporary file and ends `quarantined`. An API process is killed mid-upload and a new one started with no worker running: the row is closed after the lease lapses. A worker is restarted while an upload is streaming: the row and the file are unchanged and the upload finishes.

For A2 the worker is killed at each of the kill points DT-050 lists after the verdict, and the item is then delivered again by the queue. The test asserts the delivery count of the item so that the completion is shown to come from re-delivery.

A6 moves an item to the dead state through the delivery cap of DT-057 with a handler that never completes.

A7 runs on the compose stack with a slow stand-in inspector, stops containers by compose service name, and counts `runs` rows in the running state through the reader of DT-059 where a sandbox inspector is present. It waits by polling the counts with a deadline that is the lease length plus the queue expiry plus a margin, all read from the deadlines module.

A5 is the reader test for the audit rows. A2 is the reader test for the stored verdict of DT-050 A5: the next delivery is the consumer that acts on it. A1 is the reader test for `lease_until`: the reaper is the consumer of the lease DT-050 writes.

Mutation for A1: close every `receiving` row at start regardless of its lease; the reaper test goes red on the streaming upload, whose temporary file is gone.

Mutation for A1, second guard: run the reaper only at start; the API-only kill case passes and the case of a client that stopped sending while the API stayed up goes red with a row left open.

Mutation for A1, third guard: run the same sweep from a worker start-up hook; the worker restart case goes red.

Mutation for A2: restart inspection from the beginning for every re-delivered item regardless of its stored verdict; the malicious test goes red with an upload that ends `checking_delayed` because its bytes are gone, and no port call.

Mutation for A2, second guard: call the port outside the transaction that writes the state; the kill between the two goes red with a rejected upload and no call.

Mutation for A3: insert the audit row without the uniqueness on the upload id; the rerun test goes red with two rows.

Mutation for A4: add a route that streams by upload id without reading the state; the isolation test goes red.

Mutation for A6: close every open row whose item is not completed; the dead item test goes red on the held item.

## Must not

Close a `receiving` row whose lease is live. Sweep upload rows from the worker's start-up. Abandon an upload whose stored verdict rejects. Apply a penalty for an upload that was abandoned without a verdict. Stop a process or a container found by a search. Keep bytes of a rejected upload. Change the state machine of DT-050.

## Out of scope

The state machine, the lease column and its renewal, the verdict write, inspector precedence and the reject order (DT-050). What the port does to the account (DT-053). Reaping of sandbox children left by a kill (DT-054, through the run records of DT-059). Scanner and file checks (DT-052, DT-054).

## Open questions

- What a re-delivered item does with an upload found in `inspecting` with no verdict. Default: it inspects again, up to the retry window of DT-050; an inspector that is not idempotent would change this to `abandoned`.
- Lease length for a `receiving` row. Default: 60 seconds, renewed every 20 seconds while bytes arrive, with a reaper pass every 30 seconds; an upload that keeps sending is renewed for as long as the body deadline of DT-055 allows (300 seconds as shipped), and a longer lease would only delay the clean-up after a kill or after a client went silent.
- Whether the audit reader pages its results. Default: yes, by time, newest first, with a limit of 100 rows per call.
