---
id: DT-013
title: Record the upload quarantine, parser isolation and load test tool choices with their runs
status: proposed
priority: P1
size: M
risk: high
epic: EP-01
depends_on: [DT-002]
owns: [docs/adr/0020-*, docs/adr/0021-*, docs/adr/0022-*, tools/probes/upload-quarantine/**, tools/probes/parser-isolation/**, tools/probes/load-model/**, docs/research/upload-safety/**, docs/decisions/DT-013.md, docs/prompts/DT-013.md]
must_not_touch: [apps/**, packages/**, services/**]
---
## Goal

How a file of unknown safety is received, held, inspected and parsed is on record with the alternatives that were run, together with the choice of the load test tool.

## Context

The brief tests "corrupt file, huge file, unsupported type" and lists "security: file validation, input sanitization, resource limits" among what impresses.

DECISIONS.md, "Accounts in the first version": an upload that is confirmed malicious ends with the file deleted and the sender blocked. An upload is held under lock until it is inspected, and a file that fails is deleted. A broken file is a different case from a malicious one: it gets a specific error and the user continues.

Three records. 0020, the quarantine state machine with two volumes, against an inline scan inside the request, bytes in the database, and deletion with no audit row. 0021, where parsers and the PDF engine run: long-lived locked-down services with each run as a recorded child process, against a container started per run through the Docker socket, a stricter sandbox runtime, a process-level sandbox, a WebAssembly build of the parser, and micro virtual machines. 0022, the load test tool with an open arrival model against the closed-model tools.

Record 0021 fixes one thing for every ticket that follows. No application container mounts the Docker socket: the socket is root on the host, it does not exist in the same form on every Docker setup a reviewer may have, and containers started through it sit outside the compose project, so a kill of the stack leaves them running with nobody holding their ids. The PDF engine, the parser sandbox and the scanner are compose services on internal networks. A run inside the first two is a child process started by a small supervisor in that service; the supervisor returns the child's pid and start time, the caller stores them in the database before the run counts as started, and after a restart the worker asks the supervisor to kill whatever a previous run left, by pid and start time together.

The list of hostile files and their expected results is DT-056. The suite that runs it is DT-062.

The lab runs behind these records used distribution packages of older parsers. The product does not use those versions, and the records say which lab observations do not transfer.

## Acceptance

A1. The system shall contain accepted records 0020, 0021 and 0022 that pass the checker from DT-002. → command: `node tools/adr/check.mjs` exits 0 and lists the three records as accepted

A2. The system shall state in record 0020 the fixed order of writes (the row first in the receiving state, then the bytes under the row id, then the state change), that the verdict is stored on the row before the bytes of a rejected file are deleted, that released bytes are bound to inspected bytes by a hash stored at inspection and checked at release, and the blocking table: finding, verdict, what the user is told, how a block is lifted. → command: `node tools/adr/check.mjs --require 0020 write-order,verdict-before-delete,hash-binding,blocking-table` exits 0

A3. When `tools/probes/upload-quarantine/run.sh` is run, the system shall kill the prototype at every step of the state machine on PostgreSQL, including between the verdict write and the deletion and between the deletion and the state change, run recovery, and print per kill point the state after recovery, with no file left without a row and no malicious verdict left without its rejection. → command: `tools/probes/upload-quarantine/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0020` reports no difference

A4. The system shall state in record 0021 that no application container mounts the Docker socket and why, that the PDF engine, the parser sandbox and the scanner are long-lived services on internal networks with a read-only root, all capabilities dropped, no-new-privileges, a non-root user and pid and memory limits, that a run is a child process with a wall-clock deadline whose pid and start time are stored in the database, and that worker start-up reaps what a previous run left. → command: `node tools/adr/check.mjs --require 0021 no-docker-socket,long-lived-services,recorded-child,reap-at-start` exits 0

A5. When `tools/probes/parser-isolation/run.sh` is run, the system shall show inside the locked-down service that network access fails, a write to the root file system fails, a fork bomb stops at the process limit and a memory overrun is killed, and shall start a child run, kill the calling process, and show that the child is killed afterwards by its recorded pid and start time while a process that reuses the pid with another start time is left alone; record 0021 shall state the residual risk of a kernel escape from a shared-kernel container and name the stricter runtime as a one-line option. → command: `tools/probes/parser-isolation/run.sh` exits 0 and prints four contained rows and two reap rows

A6. The system shall state in record 0021 that the product runs no Ghostscript, that parser tools are current versions pinned and listed, and which lab observations came from older packages and do not transfer. → command: `node tools/adr/check.mjs --require 0021 no-ghostscript,pinned-versions,lab-caveat` exits 0

A7. When `tools/probes/load-model/run.sh` is run, the system shall reproduce the closed-model and open-model p95 during a three-second stall, and record 0022 shall be worded as follows: for an upload service whose arrivals do not wait for earlier requests, the open model is the right one, and a run reports dropped iterations and failures next to the latency. → command: `tools/probes/load-model/run.sh` exits 0, and `node tools/adr/check.mjs --require 0022 open-model-scope,dropped-iterations` exits 0

## Test plan

The research report behind this ticket, with its sources, is kept under `docs/research/upload-safety/` and is listed with the rerun commands of its probes by the research index (DT-002 A4). Before the files this ticket brings in are committed, the entry gate of DT-002 is run on them (`node tools/adr/entry-gate.mjs <paths>`, DT-002 A4), and its output is committed in `docs/decisions/DT-013.md`.

Probe scripts build their hostile files by hand from code in the repository. The only malware-like content is the standard antivirus test string. Every container a script starts is recorded by id and stopped by that id, and every process by its pid together with its start time.

Each record has its own probe folder, as the checker of DT-002 requires.

The reap rows of A5 are the evidence for the rule the runner (DT-059), the file checks (DT-054) and the upload recovery (DT-067) implement.

Mutation for A5: let the reap step compare the pid alone; the run goes red when the process that reused the pid is killed.

## Must not

Download or store live malware. Point any attack tool at a host other than the local stack. Describe the scanner as protection against unknown malware: it finds known signatures and nothing else. Mount the Docker socket into any container a probe starts.

## Out of scope

The file attack plan (DT-056). The implementation: HTTP edge limits (DT-055), quarantine (DT-050), upload recovery (DT-067), scanner (DT-052), sandbox checks (DT-054), the PDF runner (DT-059), account block (DT-053), the suite (DT-062), the load test (DT-061).

## Open questions

- Unverified markers. Default: a vulnerability identifier that could not be confirmed in release notes is marked "not confirmed" in the record and is not used as an argument; a confirmation in the vendor's release notes would let it be used.
- The stricter sandbox runtime as the default. Default: off, named as a one-line option, because it is not available on every Docker setup; a deployment target where it is known to be present would turn it on there.
