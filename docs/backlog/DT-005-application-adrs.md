---
id: DT-005
title: Record the HTTP adapter, progress delivery and session choices with their runs
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: [DT-002]
owns: [docs/adr/0001-*, docs/adr/0007-*, docs/adr/0009-*, tools/probes/http-adapter/**, tools/probes/sse-resume/**, tools/probes/sessions/**, docs/decisions/DT-005.md, docs/prompts/DT-005.md]
must_not_touch: [apps/**, packages/**, docs/adr/0000-template.md]
---
## Goal

The three choices on the request path of the API (the HTTP adapter under the framework, how progress reaches the browser, and how a person stays signed in) each have a record that compares named alternatives and can be re-run.

## Context

This project requires that every record shows where the chosen option is better and worse than the named alternatives and rests on a run reproducible from this repository. The template and the checker come from DT-002. The backend framework is NestJS and is not in question; the open point was the HTTP adapter under it.

Records in this ticket: 0001 the HTTP adapter under NestJS, comparing the three adapters the framework ships and naming plain Fastify, Express, Hono and FastAPI as rejected frameworks; 0007 Server-Sent Events with a durable event log against polling alone and WebSocket; 0009 server-side sessions with hashed tokens against short-lived JWT and a hosted identity provider. The other application-plane records are DT-019 and DT-037.

The adapter run exists and its result is fixed (kept in `tools/probes/http-adapter/`). What it showed:

- With only the framework's upload interceptor and its limits, no adapter stops anything early. Each answers 413 only after it has read the whole body (524 MB of 500 MB declared, 629 MB of an endless chunked body), accepts a body dribbled over 60 seconds, and takes 81 to 88 seconds to cut a client that sends headers one byte per second.
- With the same enforcement code, all three behave the same: a declared length over the cap is answered before any body byte is read (0.0 to 0.3 MB read), a chunked flood is cut at the cap plus framing (26.4 MB read for a 25 MiB cap), slow headers are cut at 5 seconds and a slow body at 20 seconds. The enforcement code has three parts: a check of the declared length before the body, a handler on the parser's limit event that writes the answer itself and stops reading the socket, and the server's header and request timeouts with a checking interval of one second.
- Enforcement does not separate the adapters. File names do: Express and the Node adapter refuse NUL, ESC, BEL, DEL and CR LF in a file name with 400, while Fastify passes them to the handler. Express is chosen.
- Two things stay open on every adapter. A file name that is not ASCII arrives as mojibake, and the parser option meant to fix it made no difference. A client that sends `Connection: close` does not receive the 413, because the connection is closed right after the answer; for that client the server still read at most 0.1 MB. The property a ticket can assert is therefore the bytes the server read, and the status the client saw is secondary.

## Acceptance

A1. The system shall contain accepted records 0001, 0007 and 0009 that pass the checker from DT-002. → command: `node tools/adr/check.mjs` exits 0 and lists the three records as accepted

A2. When `tools/probes/http-adapter/run.sh` is run, the system shall send the oversized body with a declared length, the same with `Connection: close`, the endless chunked body, slow headers, a slow body, eight parallel uploads against four slots and the hostile file names to each adapter in two profiles (the framework's limits only, and with the enforcement code), and print per adapter and attack the bytes the server read from the socket, the status the client saw and the seconds to the cut. → command: `tools/probes/http-adapter/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0001` reports no difference in bytes read and statuses

A3. The system shall state in record 0001 that Express is chosen and why (file name handling in the parser, with the rows), that the framework's interceptor alone stops no oversized or slow upload on any adapter, the three parts of the enforcement code, and what each part did in the ablation runs. → command: `node tools/adr/check.mjs --require 0001 chosen-express,interceptor-alone,enforcement-parts,ablation` exits 0

A4. The system shall state in record 0001, under Not tested and under Consequences, that a non-ASCII file name arrives wrongly decoded on all three adapters and is not resolved by the parser option, that a client sending `Connection: close` sees no status, that the socket is held for the grace period after the answer, and that HTTPS, a reverse proxy, HTTP/2 and a TypeScript build were not run. → command: `node tools/adr/check.mjs --require 0001 non-ascii-names,connection-close,grace-period,not-tested` exits 0

A5. When `tools/probes/sse-resume/run.sh` is run, the system shall drop a stream mid-way, reconnect with the last event id and print the ids received with no gap, and record 0007 shall state that the status resource is the source of truth. → command: `tools/probes/sse-resume/run.sh` exits 0 and prints a contiguous id sequence

A6. When `tools/probes/sessions/run.sh` is run, the system shall show for a server-side session and for a short-lived signed token how many seconds a request is still accepted after the account is blocked and after sign-out, and record 0009 shall rest on those rows and state what the chosen option makes worse (a database read on every request). → command: `tools/probes/sessions/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0009` reports no difference

## Test plan

Each probe script installs its own dependencies in its folder, starts what it needs, records the process id with its start time or the container id, and stops only what it recorded. Timings are compared within the tolerance the record states, and the record gives the machine and load conditions of the quoted run. Byte counts and statuses are compared exactly.

The adapter run takes about an hour on a loaded machine, most of it the slow attacks against the profile with the framework's limits only. Its output is committed next to the script so the comparison in the checker has something to compare with.

Mutation for A2: remove the handler on the parser's limit event from the enforcement profile; the chunked flood row goes red with the whole offered body read.

Mutation for A6: let the session check read a cached copy of the account; the row for a blocked account goes red with requests still accepted.

A6 is the run behind a choice that came with the starter: sessions are kept because a block must take effect on the next request, and the run measures exactly that.

## Out of scope

Implementing any of the choices: the upload limits (DT-055), the progress stream (DT-044), accounts and sessions (DT-043). The data-plane records (DT-002, DT-009, DT-016). The other application-plane records (DT-019, DT-037).

## Open questions

- Non-ASCII file names. Default: DT-055 decodes the raw bytes of the file name itself and proves a Cyrillic name survives; a parser release that decodes UTF-8 correctly would make that code unnecessary.
- The grace period before the socket is destroyed. Default: 3 seconds, as run; a measured cost in held connections under the attack suite would shorten it.
