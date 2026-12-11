---
id: DT-050
title: Hold every upload in quarantine until it is inspected
status: proposed
priority: P0
size: M
risk: high
epic: EP-06
depends_on: [DT-045, DT-057]
owns: [packages/quarantine/**, packages/db/prisma/schema/quarantine.prisma, packages/db/prisma/migrations/*_quarantine/**, packages/intake/src/release/**, apps/worker/src/inspect-upload/**, compose/quarantine.yml, tools/gen/barrels.config.inspectors.json, packages/shared-types/src/errors/quarantine.ts, packages/shared-types/src/errors/quarantine.messages.json, docs/decisions/DT-050.md, docs/prompts/DT-050.md]
must_not_touch: [packages/scanner/**, packages/file-checks/**, packages/queue/**]
---
## Goal

No uploaded byte reaches the translation pipeline, a download route or another container until the upload has been inspected and released, and what the inspection found is written down before anything is deleted.

## Context

DECISIONS.md, "Accounts in the first version": a file confirmed as malicious ends with the file deleted and the account blocked. A broken file and a malicious file are different outcomes. Uploads are therefore held under lock until inspected. The state machine is the one in ADR 0020.

Upload states: `receiving`, `quarantined`, `inspecting`, `inspected`, `releasing`, `released`, `rejected`, `abandoned`. DT-045 created the `uploads` table and `ReleasedFile`, the only type the pipeline accepts, with one constructor behind the release gate in `packages/intake/src/release/`. This ticket takes over that directory and makes the gate the release step of the state machine. It extends the table through its own schema file and migration directory (`quarantine`).

Two processes own the life of an upload, and each recovers its own part. The API process receives the bytes: a row in `receiving` carries `lease_until`, set when the row is written and renewed by the receive function while bytes arrive, at the renew interval of `packages/config/src/slices/deadlines.ts`. A row whose lease is live belongs to a request that is still sending bytes. The lease is short and the upload may be long: the relation the start-up check holds is between the lease and the renew interval (two renewals fit in one lease), and the body deadline of DT-055 is unrelated to the lease, so an upload may last many leases. The receive function holds no queue item, so its writes are outside the fenced write; their guard is the lease and the move out of `receiving`, which updates only a row still in `receiving` (listed in DT-057). Closing rows whose lease lapsed is the reaper of DT-067, which runs in the API process. The worker inspects: inspection is a queue item of the kind `inspect-upload`, registered by the directory `apps/worker/src/inspect-upload/` and enqueued in the transaction that moves the row to `quarantined`. A kill during inspection is recovered by the queue delivering that item again, with no sweep at worker start.

The handler makes every durable write through `fencedWrite` (DT-021 A5) with the attempt it was handed at fetch: the verdict, each state change, the audit row and the call to the account action port. A handler that was paused and resumes after the item went to another delivery therefore writes nothing and gets `stale_attempt`.

Inspectors are separate packages (DT-052 for known malware, DT-054 for structure and limits). Each exports `packages/<name>/src/inspector.ts` with the types it applies to and its place in the order, and the generated barrel configured in `tools/gen/barrels.config.inspectors.json` discovers them by that path. Adding an inspector tightens release without an edit here. This ticket ships one built-in inspector: size, empty file and detected type against the accepted types.

Which verdict wins decides whether an account is blocked, so it cannot depend on which inspector finishes first. Every inspector that applies runs to a verdict before a rejection is committed. A malicious verdict takes precedence over every other reject code. Among reject verdicts that are not malicious, the inspector earliest in the declared order gives the code. An archive that contains the antivirus test string is therefore rejected as malicious by the scanner and never as `unsupported_type` by the built-in inspector.

The order of a rejection matters for the block. Deleting the bytes and then crashing must not erase the reason: the verdict is committed to the upload row first, so the next delivery of the item knows that this upload was malicious and finishes the rejection (DT-067 proves that path under kills).

The action taken on an account after a malicious verdict belongs to DT-053. This ticket defines the port it implements and calls it inside the transaction that writes the `rejected` state.

The quarantine volume is declared in this ticket's own compose fragment, `compose/quarantine.yml`.

## Acceptance

A1. When an upload starts, the system shall write the upload row in `receiving` with `lease_until` first, then write bytes under the row id, renewing the lease at the renew interval only while bytes arrive, then move the state with an update that matches only a row still in `receiving`, so that after a kill at each step of the state machine every file on the quarantine volume has a row and every row names the step it reached; an upload that lasts longer than one lease and keeps sending shall keep its lease in the future and end `quarantined`; an upload that stops sending shall let its lease lapse; and a request whose row was closed meanwhile shall get an error and leave no file. → test: packages/quarantine/src/kill-points.int.spec.ts::a kill at every step leaves no file without a row, an upload longer than one lease that keeps sending is renewed, one that stops is not, and a request whose row was closed leaves no file

A2. When an upload is inspected, the system shall store the sha-256 and size of the inspected bytes, and when it is released the system shall copy to a temporary name, rename, compare the sha-256 of the released bytes with the stored one and construct `ReleasedFile` only if they match. → test: packages/quarantine/src/release.int.spec.ts::bytes changed between inspection and release are not released

A3. The system shall release an upload only when every discovered inspector that applies to its type returned clean, and an inspector that returned no verdict, failed, or timed out shall leave the upload unreleased and not rejected, with code `checking_delayed` and a retry counter. → test: packages/quarantine/src/inspectors.int.spec.ts::a missing verdict neither releases nor rejects

A4. When at least one inspector rejects, the system shall commit a rejection only after every applicable inspector has returned a verdict, shall take the malicious verdict if any inspector returned one, and otherwise the verdict of the rejecting inspector earliest in the declared order, so that the stored code is the same for every order in which the inspectors finish. → test: packages/quarantine/src/precedence.int.spec.ts::an archive holding the antivirus test string is rejected as malicious in every finishing order, and two non-malicious rejections give the code of the earlier inspector

A5. When a rejection is decided, the system shall commit the verdict, the rule and the inspector to the upload row before any byte is deleted, and a reader shall return that verdict for the row after a process restart. → test: packages/quarantine/src/verdict.int.spec.ts::the verdict is readable after a kill that lands before the delete

A6. If an upload is rejected, then the system shall delete the bytes after the verdict is committed, write the `rejected` state after the delete, call the account action port in the transaction that writes the state, and keep an audit row with id, account, sha-256, size, sanitized name, verdict, rule, inspector and policy versions and deletion time, with no bytes and no text excerpt. → test: packages/quarantine/src/reject.int.spec.ts::a rejected upload leaves an audit row and no bytes

A7. The system shall send PDF, Markdown, SRT and VTT uploads through the same state machine, and no function outside the release gate shall be able to construct `ReleasedFile`. → test: packages/quarantine/src/surface.spec.ts::ReleasedFile has one constructor and every accepted type passes through it

A8. The system shall run inspection as the queue item kind `inspect-upload`, registered by its directory and enqueued in the transaction that moves the row to `quarantined`, and if a handler writes a verdict, a state or an audit row for an item it no longer holds, whether the other delivery has completed or has fetched the item and is still running, then the system shall refuse the write with `stale_attempt` naming both attempts and leave the row as the other delivery wrote it. → test: apps/worker/src/inspect-upload/stale.int.spec.ts::a paused inspection that resumes after the verdict of another delivery writes nothing, in both variants

## Test plan

Integration tests run against a real PostgreSQL and a temporary directory for each volume, on Jest. Kill points are simulated by a hook that throws at a named step and then by a second pass that kills the process. Inspectors are faked with scripted verdicts and scripted finishing times; the real ones are tested in their own tickets.

Asserted cases inside A1: kill after write and before rename; after rename and before the row update; during inspection; after the verdict and before the delete; after the delete and before the `rejected` row; during the release copy; after the copy and before the row update. Closing the rows left open at these points is proven by DT-067; this ticket asserts the invariants that recovery relies on. The lease cases run with the shipped values of the deadlines module (lease 60 seconds, renewal every 20, body deadline 300), which pass `assertDeadlines`; the test advances a fake clock and changes no duration. First case: a body is streamed for 150 seconds, a chunk every 5 seconds; `lease_until` is read at 50, 100 and 140 seconds and is in the future each time, at least two renewals are counted, and the row ends `quarantined`. Second case: a client sends for 10 seconds and then holds the connection open in silence; no renewal follows, `lease_until` is in the past at 80 seconds, the reaper pass of DT-067 closes the row, and when the request code resumes its move out of `receiving` matches no row, it answers with an error, and no file is left under the row id.

A4 runs each fixture with every permutation of the finishing order of three fake inspectors (built-in, a scanner stand-in, a structure stand-in). Cases: malicious plus `unsupported_type`; malicious arriving last after two non-malicious rejections; two non-malicious rejections; one rejection while another inspector times out, which ends as `checking_delayed` with nothing rejected and nothing deleted.

A5 is the reader test for the stored verdict. Its consumer is the next delivery of the item, which completes a rejection from it (DT-067 A2).

A8 pauses the handler after its inspectors returned and before its write. In the first variant a second delivery completes the item. In the second the second delivery has fetched the item and is held before its own write. The stale handler is resumed in both and the row is read afterwards.

Asserted cases inside A7: a subtitle upload and a Markdown upload each show the full state history in their row.

Mutation for A1: write the bytes before the row; the kill point test goes red with an orphan file.

Mutation for A1, the lease: set the lease once and never renew it; the first lease case goes red with a lease in the past for a request that is still sending. Second mutation: renew on a timer whether or not bytes arrive; the second case goes red with a silent upload that is never reaped. Third mutation: move the state with an update by id alone; the second case goes red with a closed row brought back to `quarantined`.

Mutation for A2: skip the hash comparison at release; the changed bytes test goes red.

Mutation for A3: treat an inspector error as clean; the missing verdict test goes red.

Mutation for A4: commit the first reject verdict that arrives; the precedence test goes red on the permutation where the built-in inspector finishes before the scanner, with `unsupported_type` stored and no malicious verdict.

Mutation for A4, second guard: commit a rejection while one inspector has no verdict; the timeout case goes red with a rejected upload.

Mutation for A5: delete the bytes before the verdict is committed; the verdict test goes red with a row that has no verdict and no bytes.

Mutation for A6: write the state before deleting the bytes; the kill after state case goes red with bytes left for a rejected row.

Mutation for A7: export a second constructor of `ReleasedFile`; the surface test goes red.

Mutation for A8: write the verdict with a plain transaction in place of `fencedWrite`; the stale test goes red in the second variant with the stale handler's verdict on the row.

## Must not

Serve, preview or parse quarantined bytes in the API process. Turn an inspector failure into a verdict. Reject an upload while an applicable inspector has no verdict. Keep any bytes or text of a rejected upload. Use the declared file name in a storage path. Mount the quarantine volume into the translation engine or the PDF engine. Edit a file of the intake package outside `packages/intake/src/release/`. Edit the queue package to add the item kind.

## Out of scope

The reaper for `receiving` rows, the proof that an interrupted rejection is completed, volume isolation and the audit reader (DT-067). Known malware detection (DT-052). Structural checks and limits for PDF and text files (DT-054). Blocking and unblocking accounts (DT-053). HTTP limits (DT-055). Retention of released files after a job ends.

## Open questions

- Retention of released source files. Default: deleted 7 days after the job reaches a terminal state, configurable.
- How many times an upload waits for an inspector before it is abandoned. Default: retry with backoff for 15 minutes, then `abandoned` with code `checking_delayed` and no penalty; a scanner that needs longer to start on a small machine would raise the window.
- Whether a non-malicious rejection should wait for a scanner that is down. Default: yes, because committing `unsupported_type` while the scanner has no verdict would let a file avoid the malicious verdict by arriving when the scanner is slow; the cost is that an obviously unsupported file is answered with `checking_delayed` until the scanner is back, and a measured rate of such delays would change the default to answering at once for files over the size cap only.
