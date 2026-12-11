---
id: DT-054
title: Check PDFs and text files in a sandbox before they are released
status: proposed
priority: P0
size: M
risk: high
epic: EP-06
depends_on: [DT-013, DT-050, DT-057, DT-059]
owns: [services/parser-sandbox/**, compose/parser-sandbox.yml, packages/file-checks/**, apps/worker/src/file-checks/startup.ts, packages/config/src/slices/limits.ts, packages/shared-types/src/errors/upload.ts, packages/shared-types/src/errors/upload.messages.json, docs/decisions/DT-054.md, docs/prompts/DT-054.md]
must_not_touch: [packages/quarantine/**, packages/scanner/**]
---
## Goal

A corrupt, encrypted, scanned, booby-trapped or enormous file is turned away with its own specific reason before translation starts, and the parsing that decides this runs where a hostile file can hurt nothing.

## Context

The brief lists "corrupt PDF, scanned PDF, 400-page PDF" under failure handling and tests "corrupt file, huge file, unsupported type". Recognising that a file starts like a PDF is identification. Accepting it is a list of conditions that must all hold.

Parsers disagree on the same bytes and cannot tell a decompression bomb in advance. What contains a bomb is the memory limit and the clock of the process that parses it. Isolation is decided in ADR 0021: the sandbox is a long-lived compose service on an internal network with strict flags, a check inside it is a child process with a deadline and its own memory limit, and a stricter runtime is a documented one-line option. No container mounts the Docker socket.

A small supervisor in the sandbox starts each check as a child. This is the same table and the same rule as for PDF engine runs (DT-059): the worker commits a `runs` row with a random token in the state `requested` before it sends the spawn request, the child carries the token, the supervisor answers with pid and start time, and a child is ended only through its token, when the pid the supervisor holds for it still has the recorded start time. The row records the id and the retry count of the queue item attempt that requested the check (the `inspect-upload` item of DT-050). The reap function of DT-059 A3 ends every check left `requested` or `running` whose recorded attempt is no longer the active attempt of its item. It runs from a start-up hook of the worker (`apps/worker/src/file-checks/startup.ts`, discovered by the generated barrel), at the run reaper interval, and before a spawn request for the same item. A check of the active attempt is left alone, whichever worker runs it. The sandbox deadline is a value of the deadlines module, checked against the inspection handler's deadline by DT-057 A6.

This package is an inspector of the quarantine (DT-050). It exports `packages/file-checks/src/inspector.ts` and is discovered by the barrel. Text formats (Markdown, SRT, VTT) get the cheap checks here; their parsing limits are tested with their adapters.

## Acceptance

A1. The system shall accept a PDF only when all of these hold: `%PDF-` at offset 0, size under the cap, page count under the cap, the structural check passes in the sandbox within its deadline, no active content, and no user password. Each failure shall have its own code: `not_a_pdf`, `empty_file`, `file_too_large`, `page_limit`, `damaged_pdf`, `active_content`, `password_protected`, `unsafe_to_process`. → test: packages/file-checks/src/pdf-acceptance.int.spec.ts::each failed condition gives its own code

A2. When a PDF is checked, the system shall read the page count with a cheap read before any full parse, so that a file of 300000 empty pages is refused with `page_limit` within the stated time; and when the count is accepted, the system shall lower the job's `deadline_at`, in the fenced write that stores the verdict, to the moment the job was created plus the job deadline the deadlines module gives for that count, through `narrowJobDeadline` (DT-020 A2), which keeps the earlier moment and never fails the write. → test: packages/file-checks/src/page-cap.int.spec.ts::three hundred thousand pages are refused by the cheap page count, the job of an accepted 200-page fixture carries its creation time plus the deadline for 200 pages in place of the one for its page limit, and a fixture one page under the limit whose check is delayed by 200 seconds stores its verdict at the first delivery

A3. If the pages of a PDF are images, then the system shall reject it with `scanned_pdf`, deciding by image coverage per page, so a scan with a hidden text layer is rejected and a text PDF with illustrations is accepted. → test: packages/file-checks/src/scanned.int.spec.ts::a scan with a hidden text layer is rejected and an illustrated text PDF is accepted

A4. The system shall run every parser inside the sandbox service, a long-lived compose service with no route out, a read-only root, all capabilities dropped, no-new-privileges, a non-root user, and pid and memory limits, and the image shall contain no Ghostscript and shall list each parser tool with its pinned version in a manifest that the build verifies. → command: `services/parser-sandbox/inspect.sh` exits 0: it reads the flags from the running container, fails an outbound connection and a write to the root filesystem, and compares installed tool versions with `services/parser-sandbox/versions.txt`, and `node tools/submodules/compose-check.mjs` exits 0 with `compose/parser-sandbox.yml` declaring its `healthcheck` and a `health.probe` label with the service's health address (the grammar of DT-001 A6)

A5. When a check starts, the system shall start the parser as a child process of the sandbox supervisor with a memory limit of its own, only after a `runs` row with a random token is committed in the state `requested`, pass the token to the child, end the child at the wall-clock deadline through its token only if its pid still has the recorded start time, free the slot, keep the number of concurrent checks at or under the configured number, record on the row the item id and retry count of the attempt that requested it, and through the reap function of DT-059 A3 (at worker start, at the run reaper interval and before a spawn request for the same item) end by token every check left `requested` or `running` whose recorded attempt is not the active attempt of its item, even while another delivery of that item is live, leaving alone a check of the active attempt. → test: packages/file-checks/src/deadline.int.spec.ts::a hung parser is killed by its record, a check left by a killed worker is ended once its item is delivered again and exactly one check runs for the new attempt, and a check of the active attempt survives

A6. If a file drives the parser past its memory limit or deadline (a stream that inflates to 1 GiB, an image dimension bomb, a deeply nested object), then the system shall reject it with `unsafe_to_process`, and the API shall answer its liveness endpoint during and after the check. → test: packages/file-checks/src/bombs.int.spec.ts::bombs end as unsafe_to_process and the API stays up

A7. When a Markdown, SRT or VTT file is checked, the system shall refuse NUL bytes with `binary_in_text`, invalid UTF-8 with `invalid_utf8`, a size over the text cap with `file_too_large`, and a type outside the accepted list with `unsupported_type` whose message names the accepted types. → test: packages/file-checks/src/text.int.spec.ts::text files with binary content or invalid UTF-8 are refused with their own codes

A8. The system shall define the sandbox memory and the pid limit once in `packages/config/src/slices/limits.ts`, read the sandbox deadline and the page ceiling from the deadlines module (DT-095), take the page limit of an upload from the limits its job was accepted under through `limitsOfJob` without holding a number of its own, in a file that exports the marker `planLimitEnforcer` and builds the refusal through `limitRefusal` (DT-078 A2, A6), and the user message of each limit code shall state the value the job was accepted under. → test: packages/file-checks/src/messages.spec.ts::each limit message states the configured limit

## Test plan

Fixtures are built by script from hand-written PDF objects, and no fixture is downloaded. Integration tests start the real sandbox image on Jest. The quarantine is faked: the tests call the inspector directly.

Asserted cases inside A5: a pid that was reused by another process after the child ended is left alone and the run is marked lost; after the reap no child of an earlier check is alive in the sandbox and no `runs` row of a dead worker is left `requested` or `running`; a worker killed between the row and the supervisor's answer leaves a `requested` row that the reap ends by token; with two workers, the restart of one does not end the checks of the other. The on-call view of DT-063 reads these rows through the reader of DT-059.

Asserted cases inside A1: a PDF header after 400 bytes of junk is `not_a_pdf`; a truncated file, broken cross-reference offsets and a page tree loop are `damaged_pdf`; a file with an owner password only and an empty user password is accepted; JavaScript, a launch action and an embedded file each give `active_content`; garbage after the end-of-file marker is accepted and recorded.

Asserted case inside A4: the manifest names the stricter runtime as an option, with the one compose line that switches it on.

Mutation for A1: accept the header anywhere in the first 1024 bytes; the offset case goes red.

Mutation for A2: read the page count with the full structural check; the page cap test goes red on time. Second mutation: leave the job's deadline as intake set it; the 200-page case goes red on the deadline for 400 pages. Third mutation: count the narrowed deadline from the moment of the check; the 200-page case goes red on a moment later than creation plus the deadline.

Mutation for A3: decide by presence of extractable text; the hidden text layer case goes red.

Mutation for A5: skip the kill at the deadline; the deadline test goes red because the slot stays taken.

Mutation for A5, second guard: kill by pid without comparing the start time; the reused pid case goes red.

Mutation for A5, third guard: key the reap on "the item is not held by a live delivery" in place of the attempt; the killed-worker case goes red, because the new delivery holds the item and the old parser child keeps its slot. The case kills only the worker process, by its recorded pid and start time, with the sandbox service up.

Mutation for A5, fourth guard: reap every open check whatever its attempt; the two-worker case goes red with a live check ended.

Mutation for A5, fifth guard: send the spawn request before the row is committed; the kill between the two leaves a child whose token has no row.

Mutation for A6: remove the per-child memory limit; the bomb test goes red.

## Must not

Parse an uploaded file in the API or worker process. Clean, repair or rewrite a file on the user's behalf. Stop or kill a process found by name, command line or any search: the token of the run's row, with the pid and start time recorded for it, is the only handle. Mount the Docker socket or start a container per check. Give the sandbox a route out or a writable root. Treat a parser crash as proof of malice.

## Out of scope

Known malware signatures (DT-052). Limits at the HTTP edge (DT-055). The PDF engine's own service and runs (DT-030, DT-059). What happens to a 400-page and a 401-page PDF end to end (DT-065). Text recognition for scanned PDFs. The residual risk statement about container escape, which is written in DECISIONS.md by DT-071.

## Open questions

- PDFs with JavaScript, launch actions or attachments. Default: rejected with `active_content` and a message that suggests printing to a flat PDF; no automatic cleaning. A cleaning step would be a second parser of hostile input writing a new file, and would be added only with its own sandbox run and tests.
- Scanned PDFs. Default: rejected in the first version with `scanned_pdf`. Text recognition as a product feature would change this and is not planned before submission.
- The page cap, which is the page limit of the account's plan (DT-078) under the server's page ceiling. Default: 400 pages for both, so the brief's 400-page case is accepted and anything larger gets `page_limit`; the value is revisited after the load test (DT-061).
- The image coverage threshold for a scanned page. Default: a page counts as scanned when images cover at least 80 percent of it, and a document is scanned when at least half of its pages are; both configurable.
