---
id: DT-055
title: Stop oversized, endless and slow uploads at the HTTP edge
status: proposed
priority: P0
size: M
risk: high
epic: EP-06
depends_on: [DT-005, DT-040, DT-057]
owns: [apps/api/src/uploads/**, apps/api/src/main.ts, packages/config/src/slices/http.ts, tools/e2e/http-edge/**, docs/decisions/DT-055.md, docs/prompts/DT-055.md]
must_not_touch: [apps/api/src/jobs/**]
---
## Goal

An upload that is too large, has no end, or arrives too slowly is cut off at the HTTP server before it costs memory, disk or a worker slot, and the sender gets a specific answer when it is still listening.

## Context

The brief tests "a corrupt file, a huge file, an unsupported type" and lists "file validation, input sanitization, resource limits" under what impresses. A size limit that answers 413 while the server keeps reading the body protects nothing: the bytes still arrive. The same holds for a request timeout that is configured and then checked on a coarse interval.

The backend framework is NestJS, and the HTTP adapter under it is Fastify (ADR 0001, DT-005). Multipart bodies are parsed with `@fastify/multipart`. The run in `tools/probes/http-adapter/` measured three adapters, and its results shape this ticket:

- With the framework's file interceptor alone, every adapter read the whole 500 MB body before answering 413, accepted a body sent over 60 seconds, and took more than 80 seconds to drop a client that sent headers one byte per second. The limits of the interceptor are therefore necessary and far from sufficient.
- Three pieces of our own code gave the same result on all adapters: a check of the declared length before any body byte is read; a handler on the parser's limit event that answers, stops reading the socket and closes it after a short grace period; and the server's header timeout, request timeout and connection checking interval set explicitly, the interval at one second.
- A client that sends `Connection: close` did not receive the 413, because the connection is closed right after the response and the reset reaches the client first. The server still read almost nothing. The property is therefore stated as bytes read by the server, and the status is asserted only for a client that keeps the connection open.
- The Fastify parser does not refuse control characters in a file name: it passed NUL, ESC, BEL and DEL to the handler and cut the name at CR LF and at a double quote, where the parser of the other two adapters answered 400. The file name rule of this ticket therefore refuses control characters itself and does not rely on any parser, and the names sent in that run are its test cases (A5). Names with characters outside ASCII arrived garbled on all three, and the parser option meant to fix that had no effect.

The garbling has a known cause and a known repair. The multipart parser decodes the bytes of a plain `filename=` parameter as latin1, which maps every byte to one character and loses nothing, so encoding the received name back to bytes as latin1 and decoding those bytes as UTF-8 recovers what a browser sent. A client may instead send the extended form `filename*=UTF-8''...` with percent-encoded bytes (RFC 5987), which the parser already decodes correctly; repairing such a name a second time would garble it. The repair is therefore applied to the plain form only, and only when the bytes are valid UTF-8.

The header timeout, the request (body) timeout and the connection checking interval are read from `packages/config/src/slices/deadlines.ts`, the one module that holds every deadline (DT-095). This ticket's own config slice keeps the values that are not durations: the slot counts, the field limits and the grace allowance in bytes.

The upload route is the one created by DT-040 in `apps/api/src/uploads/`; this ticket depends on DT-040 and hardens that module. It owns the server options, the upload slot limiter and the multipart parsing rules. It adds no business logic and no second route.

## Acceptance

A1. If a request body passes the size cap, which the length check reads through `limitsFor` in a file that exports the marker `planLimitEnforcer` and refuses through `limitRefusal` (DT-078 A2, A6), then the system shall stop reading the socket, so that the bytes the server read from that connection stay at or under the cap plus the stated in-flight allowance, for a 500 MB body with a declared length (refused before the body, under 1 MB read), for the same body from a client that sends `Connection: close`, and for a chunked body with no end; a client that keeps the connection open shall receive 413 with code `file_too_large`. → command: `tools/e2e/http-edge/run.sh oversize` exits 0 and prints for each of the three variants `socket.bytesRead` of the attack connection taken from the server after the close and the bytes the client wrote before the reset, each under its bound

A2. If a client sends headers or a body slower than the configured deadline allows, then the system shall close the connection within the deadline plus the connection checking interval, with the header timeout, the request timeout and the checking interval passed to the server explicitly from the deadlines module, the interval at one second; the relation between them (the header deadline is shorter than the body deadline) is checked at start by DT-057 A6, and the body deadline is unrelated to the upload receive lease, which is renewed while bytes arrive (DT-050 A1). → command: `tools/e2e/http-edge/run.sh slow` exits 0 and prints the elapsed time for slow headers and for slow body, each under the stated bound

A3. While all upload slots are in use, the system shall answer a further upload with 429, code `too_many_uploads` and a `Retry-After` header, and the memory of the API process shall stay under the stated bound during 8 parallel uploads against 4 slots. → test: apps/api/src/uploads/slots.int.spec.ts::uploads over the slot limit get 429 with Retry-After

A4. While one account holds its share of upload slots, a number of this ticket's config slice that protects the server and is no plan value, the system shall answer a further upload from that account with 429 and shall accept an upload from a second account. → test: apps/api/src/uploads/slots.int.spec.ts::one account cannot take every slot

A5. If a multipart part carries a file name with a control character (NUL, ESC, BEL, DEL, CR, LF or any other code point below 0x20) in the name as the parser hands it over, then the system shall refuse the request by this module's own check with a specific code before any byte is stored, for each hostile name of the adapter run; a name that the parser has already cut at CR LF or at a double quote shall be refused when the part's headers are malformed as a result and otherwise kept as the cut text only, which holds no control character; when the name carries path traversal with either separator, 300 characters, a reserved device name, a double extension or a right-to-left override, the system shall keep it as sanitized and truncated metadata only and pass a storage key that contains no part of it. → test: apps/api/src/uploads/filename.int.spec.ts::each control character case of the adapter run is refused over a real multipart request on the Fastify adapter and no hostile file name reaches a storage key

A6. When a file is uploaded under a name with Cyrillic and accented Latin characters, the system shall store and return exactly those characters as the display name for both header forms: for a plain `filename=` parameter carrying raw UTF-8 bytes it shall re-decode the parser's latin1 string as UTF-8, and for the extended `filename*=UTF-8''` form it shall honour the parser's decoding and apply no second decoding; a plain name whose bytes are not valid UTF-8 shall be kept as the parser gave it. → test: apps/api/src/uploads/filename-utf8.int.spec.ts::a Cyrillic file name comes back unchanged over a real multipart request in the plain form and in the extended form, and a latin1 name that is not valid UTF-8 is not altered

A7. The system shall accept one file part per upload request and shall refuse a request with extra parts, a part with no file, or a field over the field size limit with a specific code before any byte is stored. → test: apps/api/src/uploads/multipart.int.spec.ts::malformed multipart requests are refused before storage

A8. The system shall send the security headers `X-Content-Type-Options`, `Cross-Origin-Resource-Policy` and a content security policy on every response, and shall refuse a JSON body over the JSON limit with 413. → test: apps/api/src/uploads/headers.int.spec.ts::every route sends the security headers and enforces the JSON limit

## Test plan

`tools/e2e/http-edge/run.sh` starts the API from the compose stack and drives it with a raw socket client kept in the same folder, because an ordinary HTTP client cannot send slow headers or an endless chunked body. It is the product's copy of the attack client of `tools/probes/http-adapter/`.

Bytes are measured at the connection, in two places. The server records `socket.bytesRead` of each upload connection when the connection closes and exposes the last values on the metrics endpoint; this counts what the HTTP server took off the wire, including bytes that never reached a handler. The client counts the bytes it managed to write before the connection was reset. A counter incremented by the handler is not used, because the defect being guarded against reads the socket below the handler.

Asserted cases inside A1: a keep-alive client sees 413 while it is still writing; the connection is closed after the grace period; a body exactly at the cap is accepted; for the `Connection: close` client only the byte bounds are asserted, since it may see a reset in place of a status.

A6 sends three real multipart requests over a socket and compares code points of the stored and the returned display name. The first carries the Cyrillic name as raw UTF-8 bytes in a plain `filename=` parameter, as browsers do; the run recorded in ADR 0001 shows the default decoding garbles it. The second carries the same name in the extended form only, percent-encoded. The third carries a name with the single byte 0xE9 in the plain form, which is a valid latin1 character and not valid UTF-8. A request that carries both forms is answered with the extended one, as the parser does.

Mutation for A1: remove the socket stop in the limit event handler; the chunked variant goes red with `socket.bytesRead` near the full body offered. Second mutation: remove the declared-length check; the declared variant goes red the same way.

Mutation for A2: set the connection checking interval back to the runtime default; the slow header check goes red on elapsed time.

Mutation for A3: remove the slot limiter; the 429 test goes red.

Mutation for A4: remove the per-account share; the second account test goes red.

Mutation for A5: build the storage key from the declared name; the file name test goes red. Second mutation: remove this module's control character check and rely on the parser; the NUL, ESC, BEL and DEL cases go red, because the Fastify parser passes them through.

Mutation for A6: remove the name decoding step; the plain form case goes red with garbled characters.

Mutation for A6, second guard: apply the re-decoding to every name whatever its header form; the extended form case goes red with a name decoded twice.

Mutation for A6, third guard: re-decode without checking that the bytes are valid UTF-8; the 0xE9 case goes red with a replacement character.

## Must not

Buffer an upload in memory. Trust `Content-Length` as the size. Use the declared file name or the declared content type for any decision other than display. Add a route that serves stored bytes from this module. Add a second upload route. Raise a limit to make a test pass. Add a test-only route to the product. Rely on the framework's file interceptor limits alone.

## Out of scope

What happens to the bytes after they are received (DT-050). Content checks (DT-052, DT-054). Rate limits on sign-in (DT-043) and on tokens (DT-049). A reverse proxy in front of the API, TLS and HTTP/2, which the adapter run did not cover.

## Open questions

- The size cap, which is the size limit of the uploading account's plan (A1, DT-078), read after the guard has resolved the account from the request headers and before any body byte, with the server ceiling of the intake config slice bounding it for every account. Default: 25 MiB for PDF and 170 kB for Markdown and subtitle files on the one plan this version ships.
- The body deadline. Default: 300 seconds in the deadlines module, sized from the 25 MiB cap at a minimum rate of about 0.7 Mbit/s; the header deadline is 10 seconds. A larger cap or slower clients to serve would raise it, and nothing else depends on it.
- Slot counts. Default: 4 upload slots in total and 2 for one account, both server values of the edge. They bound uploads being received and are unrelated to the plan's limit on translations at once, which counts jobs in flight and is enforced at intake (DT-078 A7).
- The grace period before the socket is closed after an over-limit answer. Default: 3 seconds, the value used in the adapter run; it lets a listening client read the 413 and lets an attacker hold a socket that long. A measured need for more connections would shorten it.
- Where the per-connection byte values are exposed before the metrics endpoint of DT-063 exists. Default: they are registered through the telemetry package that DT-001 carries over, and DT-063 adds them to the documented metric list.
