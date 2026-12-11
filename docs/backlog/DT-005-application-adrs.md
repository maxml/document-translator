---
id: DT-005
title: Record the HTTP adapter, progress delivery and session choices with their runs
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: [DT-002]
owns: [docs/adr/0001-*, docs/adr/0007-*, docs/adr/0009-*, tools/probes/http-adapter/**, tools/probes/mcp-adapters/**, tools/probes/sse-resume/**, tools/probes/sessions/**, docs/decisions/DT-005.md, docs/prompts/DT-005.md]
must_not_touch: [apps/**, packages/**, docs/adr/0000-template.md]
---
## Goal

The three choices on the request path of the API (the HTTP adapter under the framework, how progress reaches the browser, and how a person stays signed in) each have a record that says which questions its run asked, what it did not measure, and why the choice follows, and each run can be repeated.

## Context

This project requires that every record rests on a run reproducible from this repository and keeps three things apart: the questions the run asked with the result per question, what was not measured and where the options are known to differ, and the decision. The template and the checker come from DT-002. The backend framework is NestJS and is not in question; the open point was the HTTP adapter under it.

Records in this ticket: 0001 the HTTP adapter under NestJS, comparing the three adapters the framework ships (Fastify, Express, Node) and naming plain Fastify, Express, Hono and FastAPI as rejected frameworks; 0007 Server-Sent Events with a durable event log against polling alone and WebSocket; 0009 server-side sessions with hashed tokens against short-lived JWT and a hosted identity provider. The other application-plane records are DT-019 and DT-037.

The adapter is Fastify (`@nestjs/platform-fastify`). Two runs exist and their results are fixed: the upload attacks (kept in `tools/probes/http-adapter/`) and the MCP endpoint on each adapter (kept in `tools/probes/mcp-adapters/`, started with `./run.sh`). Record 0001 states them in three parts.

Questions asked and the result per question:

- Upload size limits with the framework's upload interceptor only. No adapter stops anything early: each answers 413 after it has read the whole body (524 MB of 500 MB declared, 629 MB of an endless chunked body).
- Upload size limits with our enforcement code. On every adapter a declared length over the cap is answered before any body byte is read (0.0 to 0.3 MB read) and a chunked flood is cut at the cap plus framing (26.4 MB read for a 25 MiB cap). The enforcement code has three parts: a check of the declared length before the body, a handler on the parser's limit event that writes the answer itself and stops reading the socket, and the server's header and request timeouts with a checking interval of one second. Time to the 413 for the chunked flood was 0.4 to 0.8 seconds on Express and Node and 1.5 to 1.6 seconds on Fastify; peak memory with eight parallel uploads was 148 MiB on Fastify and 160 to 162 MiB on the other two.
- Slow headers and a slow body. With the interceptor only, a body dribbled over 60 seconds is accepted and slow headers are held 81 to 88 seconds on every adapter. With the enforcement code, slow headers are cut at 5 seconds and a slow body at 20 seconds on every adapter.
- Hostile file names. Express and the Node adapter refuse NUL, ESC, BEL, DEL and CR LF in a file name with 400 in the parser. Fastify passes NUL, ESC, BEL and DEL to the handler and cuts the name at CR LF and at a double quote. On Fastify the handler has to refuse control characters itself; DT-055 A5 owns that rule on any adapter, with the cases of this run as its tests.
- The MCP endpoint. The official NestJS MCP package 1.0.0 behind the bearer-token guard was started on each adapter and driven by one client: 401 without a token, with a wrong token and with a blocked account's token; initialize, tool list and a tool call that receives the caller's identity; a second account; an unknown method; a foreign Origin answered 403. The client output is byte for byte the same file on the three adapters. An earlier MCP run had used the Node adapter only.

Not measured, and where the adapters are known to differ: the plugin and hook model (Fastify's encapsulated plugins against Express middleware), request and response schema validation, throughput under load, the ecosystem of middleware written for each, HTTPS, a reverse proxy, HTTP/2 and a TypeScript build. Not yet run on Fastify at all: the progress event stream and the official idempotency and storage packages. Those three are acceptance lines with tests in the tickets that own them (the stream in DT-044 A1, the idempotency package in DT-040 A2, the storage package under a real upload in DT-040 A1), and the record lists them as unverified until those tests exist.

Exposure of this product to each difference that was not measured, with the ticket that would show a problem. Request and response schema validation: exposed, since both doors derive their request schema from one definition; DT-045 and DT-042 would show it. The plugin and hook model: exposed where the upload limits hook into the parser; DT-055 would show it. Throughput under load: exposed; the load run of DT-061 would show it. The middleware ecosystem: exposed through three official packages only, listed above as unverified with their tests. A TypeScript build: exposed; the build of DT-001 A2 would show it. HTTPS, a reverse proxy and HTTP/2: no exposure in the compose stack, where the API speaks plain HTTP/1.1; they belong to a deployment outside this repository, and the record says they are unknown there.

Decision: Fastify. The record states the rows that favour it and the rows against it. For it: the lowest peak memory with eight parallel uploads, 148 MiB against 160 to 162 MiB, with the same bytes read under every attack once the enforcement code is in place. Against it: the answer to a chunked flood takes 1.5 to 1.6 seconds against 0.4 to 0.8, which is inside the header deadline this product sets, and the handler has to refuse control characters in a file name that the other two parsers refuse themselves, which costs one validation rule that DT-055 A5 owns on any adapter. The MCP client output is the same file on the three adapters, so the MCP door does not constrain the choice. The record may add that the workspace this project began from already ships and wires this adapter; it gives that no weight as a reason, names nothing and describes nothing about that workspace.

Two things stay open on every adapter. A file name that is not ASCII arrives as mojibake, and the parser option meant to fix it made no difference. A client that sends `Connection: close` does not receive the 413, because the connection is closed right after the answer; for that client the server still read at most 0.1 MB. The property a ticket can assert is therefore the bytes the server read, and the status the client saw is secondary.

## Acceptance

A1. The system shall contain accepted records 0001, 0007 and 0009 that pass the checker from DT-002, including its three-part structure and its wording rule. → command: `node tools/adr/check.mjs` exits 0 and lists the three records as accepted

A2. When `tools/probes/http-adapter/run.sh` is run, the system shall send the oversized body with a declared length, the same with `Connection: close`, the endless chunked body, slow headers, a slow body, eight parallel uploads against four slots and the hostile file names to each adapter in two profiles (the framework's limits only, and with the enforcement code), and print per adapter and attack the bytes the server read from the socket, the status the client saw and the seconds to the cut. → command: `tools/probes/http-adapter/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0001` reports no difference in bytes read and statuses

A3. When `tools/probes/mcp-adapters/run.sh` is run, the system shall start the same MCP server behind the token guard on the Fastify, Express and Node adapters, drive each with the same client through the cases listed in Context, and write one client output file per adapter. → command: `tools/probes/mcp-adapters/run.sh` exits 0 and prints `client outputs identical: 3 of 3` after comparing the three files byte for byte

A4. The system shall state in record 0001, as separate sections, the questions asked with one result row per question and adapter, the differences that were not measured (plugin and hook model, schema validation, throughput under load, middleware ecosystem, HTTPS, a reverse proxy, HTTP/2, a TypeScript build), for each of those differences whether this product is exposed and the ticket that would show it, the parts not yet run on Fastify with the acceptance line that will run each, and the decision with the measured rows for and against the choice as Context gives them; it shall name Fastify as chosen, state that the framework's interceptor alone stops no oversized or slow upload on any adapter, the three parts of the enforcement code with what each did in the ablation runs, that a non-ASCII file name arrives wrongly decoded on all three adapters, that a client sending `Connection: close` sees no status, and that the socket is held for the grace period after the answer. → command: `node tools/adr/check.mjs --require 0001 questions,not-measured,exposure,unverified-on-fastify,decision,rows-for,rows-against,chosen-fastify,interceptor-alone,enforcement-parts,ablation,non-ascii-names,connection-close,grace-period` exits 0

A5. When `tools/probes/sse-resume/run.sh` is run, the system shall drop a stream mid-way, reconnect with the last event id and print the ids received with no gap, and record 0007 shall state that the status resource is the source of truth. → command: `tools/probes/sse-resume/run.sh` exits 0 and prints a contiguous id sequence

A6. When `tools/probes/sessions/run.sh` is run, the system shall show for a server-side session and for a short-lived signed token how many seconds a request is still accepted after the account is blocked and after sign-out, and record 0009 shall rest on those rows and state what the chosen option makes worse (a database read on every request). → command: `tools/probes/sessions/run.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0009` reports no difference

## Test plan

Before the probes this ticket brings in are committed, the entry gate of DT-002 is run on them (`node tools/adr/entry-gate.mjs <paths>`, DT-002 A4), and its output is committed in `docs/decisions/DT-005.md`.

Each probe script installs its own dependencies in its folder, starts what it needs, records the process id with its start time or the container id, and stops only what it recorded. Timings are compared within the tolerance the record states, and the record gives the machine and load conditions of the quoted run. Byte counts and statuses are compared exactly.

The adapter run takes about an hour on a loaded machine, most of it the slow attacks against the profile with the framework's limits only. Its output is committed next to the script so the comparison in the checker has something to compare with. The MCP run takes under a minute and commits its three client output files.

The MCP record (0008, DT-019) cites `tools/probes/mcp-adapters/` under Links and keeps its own probe directory under Reproduce, so no two records share a Reproduce directory.

Mutation for A2: remove the handler on the parser's limit event from the enforcement profile; the chunked flood row goes red with the whole offered body read.

Mutation for A3: make the guard on one adapter accept a blocked account's token; the comparison goes red with one output file that differs.

Mutation for A4: write "the adapters are equivalent" or "no difference decides anything for this product" into record 0001; the checker's wording rule (DT-002 A2) goes red and names the sentence.

Mutation for A6: let the session check read a cached copy of the account; the row for a blocked account goes red with requests still accepted.

A6 is the run behind the session choice: sessions are kept because a block must take effect on the next request, and the run measures exactly that.

## Out of scope

Implementing any of the choices: the upload limits (DT-055), the progress stream (DT-044), accounts and sessions (DT-043). The data-plane records (DT-002, DT-009, DT-016). The other application-plane records (DT-019, DT-037).

## Open questions

- Non-ASCII file names. Default: DT-055 decodes the raw bytes of the file name itself and proves a Cyrillic name survives; a parser release that decodes UTF-8 correctly would make that code unnecessary.
- The grace period before the socket is destroyed. Default: 3 seconds, as run; a measured cost in held connections under the attack suite would shorten it.
- Whether the slower answer to a chunked flood on Fastify matters. Default: no, since the bytes read are the same and the answer arrives inside two seconds; a measured gap on a quiet machine above the header deadline would reopen it.
