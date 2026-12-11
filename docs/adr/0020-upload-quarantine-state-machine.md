---
status: accepted
deciders: mliashenko
date: 2026-12-11
confidence: medium
---

# 0020 Upload quarantine state machine

## Context and problem statement
A file of unknown safety arrives and must be held and inspected before anything parses it. A confirmed malicious upload ends with the file deleted and its sender blocked; a broken file is a different case, with a specific error and the user able to continue.
The stand-in scanner knows only the antivirus test string; the real scanner finds known signatures and nothing else and is not protection against unknown malware.

## Decision drivers
- Keep uninspected bytes out of parsers and served locations.
- Recover safely after process termination, including around deletion and release.
- Retain an auditable reason for rejection and account blocking.
- Give broken or unsupported files a specific error without blocking the sender.

## Considered options
The options are (A) quarantine state machine with two volumes and a row per upload in PostgreSQL, (B) inline scan inside the request, no held state, (C) file bytes stored in the database row, and (D) deletion of a rejected file with no audit row.

## Decision outcome
Chosen option: (A) quarantine state machine with two volumes and a row per upload in PostgreSQL, because it provides a recoverable held state, keeps parsing limited to released bytes, and records rejection and blocking decisions.

### Write order
The receiver creates the row first in state receiving, writes the bytes under the row id, then changes the state to quarantined. A kill at any point leaves either a row with no bytes, which recovery marks abandoned, or bytes found by their row id; bytes can never exist without a row.

### Verdict before delete
The verdict and the hash of the inspected bytes are written on the row in one write before bytes of a rejected file are deleted. Rejection of a malicious file and the sender block are one transaction. Every state change writes an audit row in the same transaction, and audit rows are never deleted. A kill between the verdict write and deletion, or between deletion and the state change, recovers to rejected with the block recorded. The same order holds when release finds that the bytes changed: the reject_integrity verdict is written first, the bytes are deleted after, and a row in the state releasing with no bytes in either volume is a state the checker names and the machine cannot reach. Recovery handles each row on its own: a row it cannot advance does not stop the rows after it, and its error is raised after every row was tried.

### Hash binding
Released bytes are bound to inspected bytes by a SHA-256 stored at inspection. Release copies the bytes, hashes the copy, and compares it with the stored hash. A difference rejects the upload with verdict reject_integrity and does not block the sender.

### Blocking table
| Finding | Verdict | What the user is told | How a block is lifted |
| --- | --- | --- | --- |
| Antivirus test string found | reject_malware; file deleted; sender blocked | The file was rejected as malicious and the account is blocked. | An administrator lifts the block with a reason, recorded as an audit event (ticket DT-053). |
| Broken or unsupported file | reject_format; no block | A specific error about the file; the user continues. | Nothing to lift. |
| Bytes changed between inspection and release | reject_integrity; no block | The upload could not be verified and may be sent again. | Nothing to lift. |
| Scanner not available | No verdict; upload waits in quarantine and is retried; no block | The upload is still being checked. | Nothing to lift. |
| Process killed before the state change after receiving | abandoned; no penalty | The upload may be sent again. | Nothing to lift. |
| Blocked sender uploads again | refused_account_blocked; the probe shows one row in total and nothing stored in either volume | The upload is refused because the account is blocked. | An administrator lifts the block with a reason, recorded as an audit event (ticket DT-053). |

### Consequences
- Good, uninspected bytes stay in quarantine, and a parser may read only from the released volume.
- Good, durable rows and audit events support recovery and explain rejection and blocking decisions.
- Bad, uploads wait in quarantine when the scanner is unavailable, and recovery and audit handling add implementation work.

### Measured rows for the choice
- Q1 A: All 21 scenarios and 14 kill points ended with invariants holding and 0 failures.
- Q2 A: Kills after-verdict-before-delete and after-delete-before-state both recover to rejected/reject_malware with the sender blocked.
- Q3 A: A kill after-scan-before-verdict recovers to rejected/reject_malware with the sender blocked.
- Q4 A: Bytes changed while down end rejected/reject_integrity with the sender not blocked, also when recovery itself is killed after the verdict is written and before the bytes are deleted (the row says rejected, the bytes are swept on the next recovery).
- Q5 A: Scanner down then back ends released/ok after recovery runs again; while the scanner is out, uploads wait in quarantine without a verdict.
- Q8 A: The hand-applied mutations recorded in the research report, deleting bytes before storing the verdict and skipping the release hash comparison, each turned the run red with exit 1.

### Measured rows against the choice
- Q6 A: Kills after-rename-before-state, after-bytes-before-rename, mid-bytes, and after-row-before-bytes end abandoned; the sender's upload is dropped and must be sent again.
- Q7 A: A blocked sender's next upload is refused_account_blocked with one row in total and nothing stored; a sender who was blocked cannot send anything until an administrator lifts the block.

### Exposure to differences not measured
- D1: exposed (no), because the product keeps bytes on a volume; ticket: DT-050
- D2: exposed (yes), because a request slot is held for the scan and a dropped connection loses the upload; ticket: DT-052
- D3: exposed (yes), because a rejection without an audit row leaves no reason for an administrator lifting a block; ticket: DT-067
- D4: exposed (yes), because the probe directories share a disk while real volumes may fail separately and moving between them requires a copy; ticket: DT-050
- D5: exposed (yes), because a real scanner timeout or crash mid-stream was not run; ticket: DT-052

## Pros and cons of the options

### (A) Quarantine state machine with two volumes and a row per upload in PostgreSQL
- Good, the held state, recovery, and audit trail support safe inspection and explainable rejection.
- Bad, uploads wait during scanner outages, and the state machine requires recovery handling.

### (B) Inline scan inside the request, no held state
- Good, it avoids a held-state workflow and can return a scan result within the request.
- Bad, it ties up a request slot for the whole scan and loses the upload if the connection drops.
- Rejected because: it couples upload completion to request lifetime and provides no held state for recovery.

### (C) File bytes stored in the database row
- Good, row and bytes would share an atomic commit.
- Bad, it increases database size and backup weight and streams 100 MiB through the database.
- Rejected because: database size, backup weight, and database streaming are costs for file storage.

### (D) Deletion of a rejected file with no audit row
- Good, it simplifies rejection by omitting the audit row.
- Bad, it leaves no evidence of why an account was blocked, which an administrator needs to lift a block.
- Rejected because: the administrator lift requires a recorded reason for the block.

## Questions asked and results
| Question | Option | Result |
| --- | --- | --- |
| Q1: Did invariants hold across the scenarios and kill points? | A | Invariants held in all 21 scenarios and 14 kill points; failures 0. |
| Q2: Was a malicious verdict left without rejection and a block after kills around deletion and the state change? | A | No; both kills end rejected/reject_malware with the sender blocked. |
| Q3: What happens after a kill following the scan but before the verdict write? | A | Recovery ends rejected/reject_malware with the sender blocked. |
| Q4: Does a file changed after inspection reach the released volume? | A | No; it ends rejected/reject_integrity and the sender is not blocked. |
| Q5: What happens when the scanner is down and then returns? | A | The upload waits without a verdict, then recovery releases it as ok. |
| Q6: What happens to an upload killed before its state change? | A | It is abandoned and the sender is not blocked. |
| Q7: Does a blocked sender's next upload create bytes? | A | It is refused_account_blocked; quarantine 0, released 0. |
| Q8: Did the recorded hand-applied mutations preserve the run result? | A | No; both turned the run red with exit 1. |
| Was option B built and run? | B | not run |
| Was option C built and run? | C | not run |
| Was option D built and run? | D | not run |

## Not tested
Options B, C, and D were not built or run, and latency and throughput of any option were not measured.
The real scanner was not tested. Two real volumes on separate disks were not tested; the probe used two directories. A real persistent database under load, concurrent uploads, and disk full were not tested.

## Known differences not measured
- D1: Bytes in the database row in option C would make the row and bytes one atomic commit, removing the receiving and abandoned states, at the cost of database size and backup weight and streaming 100 MiB through the database.
- D2: An inline scan in the request in option B has no held state and no recovery code, but ties up a request slot for the whole scan time and loses the upload when the connection drops.
- D3: Deletion with no audit row in option D is simpler but leaves no evidence why an account was blocked, which DT-053 needs for an administrator lift.
- D4: The two probe directories share one disk; two real volumes may fail separately, and a move between them is a copy.
- D5: The stand-in scanner never fails midway; a real scanner timeout or crash mid-stream was not run.

## Reproduce
Run `tools/probes/upload-quarantine/run.sh`; the committed output of the quoted run is under `tools/probes/upload-quarantine/output/`.

## Links
- docs/research/upload-safety/README.md, section Quarantine probe
- DT-050
- DT-052
- DT-053
- DT-054
- DT-067
