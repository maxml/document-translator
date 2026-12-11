# Upload safety research

This report backs three decisions: how an uploaded file is received, held and inspected before anything parses it (the quarantine), where the parsers and the PDF engine run (isolation), and which tool measures load. Every claim rests on a run in this repository or on a source in `sources.md`. Where a claim could not be confirmed it says "not confirmed" and is not used as an argument.

## How to rerun

Each probe has a `run.sh`, prints its result and exits 0 only when the claim holds. The output of the last run is committed next to the script as `output/expected-output.txt`.

| Probe | Command | What it shows |
| --- | --- | --- |
| Quarantine | `tools/probes/upload-quarantine/run.sh` | The state machine on PostgreSQL, killed at 13 steps, with recovery and the invariants checked after each |
| Isolation | `tools/probes/parser-isolation/run.sh` | Four contained rows and two reap rows in one locked-down compose service |
| Load model | `tools/probes/load-model/run.sh` | Closed and open arrival models during a three second stall |

The probes need Docker with the compose plugin, Node and network access to pull the images once. They talk to the local machine only. Every container they start is removed by the id Docker printed, and every process is stopped by its pid after its start time was checked. The hostile files are built by hand in `tools/probes/upload-quarantine/src/driver.mjs`; the only malware-like content is the standard antivirus test string, assembled from two halves in `src/scanner.mjs`.

## Findings by layer

The observations in this section come from a lab run on 2026-12-10 with distribution packages of older tools: qpdf 11.3.0, poppler 22.12.0, MuPDF 1.21.1 and Ghostscript 10.00.0 (pdfcpu 0.16.4 and ClamAV 1.5.5 were current). The product pins current versions and does not run Ghostscript. Observations about how the older packages behave, in particular which of them hang on a decompression bomb and which one removes active content, describe the lab and do not transfer. What transfers is the shape of the finding: no tool tells a bomb from a normal file in advance, so limits on memory and time around the run are the control.

The edge. Two HTTP stacks (Fastify 5.12.8 with `@fastify/multipart` 10.1.9 and Express 5.3.0 with busboy 1.6.0) answered 413 at a 25 MiB limit but read the whole body first: 524 MB for an ordinary oversized request and 629 MB for an endless chunked body. Destroying the socket when the limit event fires cut the read to 26 MB on Express; the same step was not confirmed on Fastify. A header timeout of 5 s fired after 30 to 44 s because Node checks connections every 30 s (`connectionsCheckingInterval`). A header timeout passed to the Fastify constructor was ignored in the lab. With `requestTimeout` 20 s a body dribbled over 50 s was accepted by Fastify and cut by Express; the cause on Fastify was not established. A semaphore of four slots turned eight parallel 20 MB uploads into four accepted and four 429 answers.

File type. Three type detectors (libmagic, file-type, Magika) disagree on the same bytes. The one rule that held is a `%PDF-` signature in the first 1024 bytes followed by a successful parse inside the sandbox. The 1024 byte window is a choice made here, not taken from a source.

The scanner. ClamAV 1.5.5 needs about 950 MiB of memory in the lab (its documentation asks for at least 3 GiB), took 24 to 58 s to start and scanned 50 MB in 3 to 6 s. It found the test string in four of five placements and missed it after `%%EOF`. It found nothing in a PDF with JavaScript and launch actions, and nothing in the bombs. It finds known signatures and nothing else, and no record may describe it as protection against unknown malware. A vulnerability identifier that was claimed for its PDF parser is not in its release notes: not confirmed, not used. The `StreamMaxLength` option cuts the stream and the client sees a broken pipe.

PDF content. A one megabyte PDF that inflates to one gibibyte inside a content stream killed `qpdf --check` at a one gibibyte memory limit and hung four other tools until a 20 s timeout. 300000 empty pages made four validators time out while `pdfinfo` answered in 751 ms. `pdfid` reports active content (`/JS`, `/OpenAction`, `/Launch`, `/EmbeddedFile`). A PDF with a user password is refused and one with only an owner password opens.

Markdown. markdown-it with `html: false` produced no active element in the lab, and its documentation says the output is safe without a sanitizer. marked with default options does not make that promise and raised a RangeError on deep nesting and on a 20 MB input.

Links. A strict gateway that rebuilds the address from parsed parts passed 30 of 30 cases. The host list is an assumption of the author. A domain allowlist alone does not stop DNS rebinding (OWASP).

## Quarantine probe

The machine has the states receiving, quarantined, inspecting, inspected, releasing, released, rejected and abandoned, and two volumes: bytes land in a quarantine volume and move to a released volume only after a clean verdict. The probe writes in a fixed order: the row first in the state receiving, then the bytes under the row id, then the state change. It stores the verdict and the hash of the inspected bytes on the row in one write before the bytes of a rejected file are deleted. Release copies the bytes, hashes the copy and compares it with the stored hash. A rejection of a malicious file and the block of the sender are one transaction, and every state change writes an audit row in the same transaction.

Result of the last run (`tools/probes/upload-quarantine/output/expected-output.txt`): 21 scenarios, 14 kill points, 0 failures. The release step that rejects changed bytes writes the reject_integrity verdict on the row first and deletes the bytes after it; the extra kill point is a kill of the recovery between the two, and the next recovery removes the leftover bytes of the rejected row. Recovery handles each row on its own, so one row it cannot advance does not stop the rows after it, and its error is raised once every row was tried. A scenario with a row whose bytes path is a directory and an honest upload behind it shows this; the run turned red ("the upload behind the stuck one is quarantined, not released") when the error was raised at once. The invariant check names a row in the state releasing whose bytes are in neither volume. At every kill point recovery ended in a terminal state, no file was left without a row, and no malicious verdict was left without its rejection and the block. A kill after the file was renamed but before the state changed ends in "abandoned": the sender's upload is dropped without penalty and may be sent again. A scanner outage is a retry and never a verdict: the upload waits in quarantine until the scanner is back. Bytes appended to a file while the process was down are caught by the hash check and end in a rejection that does not block the sender.

The scanner in the probe is a stand-in that knows only the test string. It shows how a verdict flows through the machine and says nothing about detection.

Two mutations were applied by hand and each turned the run red. Deleting the bytes of a rejected file before the verdict is stored: the new kill point between the scan and the verdict write leaves a row in the state inspecting with no bytes (the run printed "state inspecting but the bytes are gone" and exited 1). Skipping the hash comparison at release: the file changed while the process was down was released, and the run printed "released bytes differ from the inspected hash".

## Isolation probe

One long-lived compose service runs a small supervisor under these settings: read-only root file system, all capabilities dropped, `no-new-privileges`, user 65534, 64 processes, 256 MiB of memory, one CPU, an internal network and no bind mount (so no Docker socket). A run is a child process of the supervisor with a wall-clock deadline. The supervisor returns the pid and start time of the child at once; the caller stores them before the run counts as started.

Each contained row counts only for the error that proves containment: `ENETUNREACH` and `EAI_AGAIN` for the network, `EROFS` on both paths for the root write, `EAGAIN` for the process limit. Any other error (a permission error, a missing program) prints a row that is not as claimed. With the read-only root switched off in `compose.yml` the root-write row printed "NOT AS CLAIMED" with `EACCES` on both paths and the run exited 1. Each run uses its own compose project name and image tag, so two runs at once do not share a container.

Contained rows of the last run: the network connection and the name lookup both failed (`ENETUNREACH`, `EAI_AGAIN`), writes to `/etc` and `/app` failed with `EROFS`, a process spawning loop stopped at 42 children with `EAGAIN`, and a memory overrun was killed with the kernel `oom_kill` counter going from 0 to 1. A run with a 1500 ms deadline was killed by the supervisor.

Reap rows: a worker started a run and stored its pid and start time, then was killed. The run stayed alive. The reap by pid and start time then killed it and the run was gone afterwards. In the second row a live process held the recorded pid but had a different start time; the reap left it alone and it was alive afterwards. The collision is staged: the host's pid limit is 4194304, so waiting for a natural pid reuse is not practical, and the probe builds the record from the pid of a live process and the start time of the run that is gone. The decision on kill and the effect of the kill are real. Mutation: removing the start time comparison from `reap` made the second row print "killed" and the run exit 1.

Residual risk. Containers share the kernel of the host, so a kernel flaw can let a hostile file's parser escape; the limits above reduce what a parser can do and do not remove that risk. gVisor (`runsc`) ran the same flags in the lab with the same result and needs an install and a Docker restart, so it is named as a one-line option (`runtime: runsc` on the service) and is off by default. bubblewrap isolates but does not fit a compose service, a WebAssembly build of MuPDF is AGPL licensed and did not survive the decompression bomb within 30 s, and Firecracker needs KVM. nsjail and Firecracker were read about and not run.

A named volume created by Docker belongs to root, and a service that runs without root cannot write to it. A tmpfs mount with `uid` and `gid` works and is what the probe uses for the supervisor socket.

## Load model probe

A mock service answers a health route and stalls every request for 3 s once, 5 s into a 20 s run. k6 2.4.0 drives it from a container on the loopback interface, once as a closed model (5 looping users) and twice as an open model (50 arrivals per second, with enough virtual users and with only 10).

| Model | Requests | p95 | Max | Dropped iterations |
| --- | --- | --- | --- | --- |
| Closed, 5 users | 25223 | 7.12 ms | 2999.56 ms | 0 |
| Open, 50 per second | 1000 | 1993.08 ms | 2996.78 ms | 0 |
| Open, only 10 virtual users | 861 | 5.08 ms | 2998.68 ms | 140 |

The closed model sends a new request only after the last answer, so during the stall it stops sending and the stall is five slow requests among twenty-five thousand. The open model keeps arriving and shows it. The third row is a second reason to report dropped iterations next to latency: with too few virtual users the arrivals that find none free are not sent, the latency looks healthy, and only the dropped counter says the run failed to offer the load. Earlier runs on a busier machine gave closed p95 between 1.2 and 20 ms and open p95 between 1.56 and 2.0 s; the order of magnitude, not the value, is the finding. In the lab, autocannon with `-R 50` and Artillery with an arrival rate behaved like the open model and Locust without a `wait_time` like the closed one.

## Open items

The lab measured a hostile-file corpus with older tools; the product's pinned versions must be run against the hostile list of the file attack plan. The quarantine probe uses a stand-in scanner and a memory-backed database; the product uses the real scanner and a persistent one, and the claim tested is the order of writes and the recovery, not scanner behaviour. A `StreamMaxLength` of 100 MB and a limit of 25 MiB per file were lab values and the product's limits are set by the tickets that implement the edge.

## Sources

Every document the claims above rest on is listed with its address and the quoted sentence in `sources.md` next to this file.
