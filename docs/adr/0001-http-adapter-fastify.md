---
status: accepted
deciders: the project author
date: 2026-12-14
confidence: medium
---
# 0001 HTTP adapter under NestJS: Fastify

## Context and problem statement

The backend framework is NestJS and is not in question. The open point was the HTTP adapter under it. NestJS 12 ships three: Fastify, Express and a Node adapter built directly on the `http` module. The API takes uploads of up to 27 MiB by default (the `UPLOAD_MAX_BYTES` ceiling of `apps/api/src/jobs/upload-limit.ts`), serves job status and downloads, and hosts the MCP endpoint, so the adapter decides how an oversized, endless, slow or hostile upload is handled before any product code runs.

What the code does today, read on 2026-12-14. `apps/api/src/server.ts` creates the application with `FastifyAdapter` and registers `@fastify/multipart` with a file size limit equal to the ceiling and one file per request. `apps/api/src/jobs/jobs.controller.ts` refuses a declared `Content-Length` over the ceiling, streams the file part through a `CeilingStream` that fails the stream when more than the ceiling has passed or when the parser reports that it cut the file, and drains the file part when the request is refused. The API sets no header timeout, request timeout or connection checking interval, so the defaults of Node and Fastify apply, and it uses neither the throttler package nor the security headers package nor a session plugin. It has no event stream route: progress is read by polling (record 0007), so the shutdown rule for open streams has nothing to apply to today. The MCP endpoint is `@nestjs/mcp` behind the global guard (`apps/api/src/mcp`).

The workspace this project began from already ships and wires this adapter. This is a fact about the starting point and not a reason for the choice.

Versions pinned by the probes: NestJS 12.6.3, Fastify 5.12.9, Express 5.3.0, `@fastify/multipart` 10.1.10, multer 2.5.0, `@nestjs/mcp` 1.0.0, `@nestjs/throttler` 6.8.0, `@nestjs/swagger` 12.1.3 (registry read 2026-12-14).

Two runs back this record. The attack run (`tools/probes/http-adapter/run.sh`) sends the same raw socket attacks to each adapter in several profiles. The depth run (`tools/probes/http-adapter/run.sh --depth`) asks Fastify and Express what the attack run left out. A third probe (`tools/probes/mcp-adapters`) drives the MCP endpoint on each adapter. Both runs were made on a machine shared with other work: the load average of 18.6 to 39.9 in the attack run and 19.3 to 29.3 in the depth run is on every timing line, and the machine is described in the first line of each output.

## Decision drivers

- A request that can never be accepted is refused before its body is read.
- A slow header or a slow body is cut within seconds and not minutes.
- The adapter has to carry the MCP endpoint, the multipart upload and the OpenAPI interface the API ships.
- The file name the handler receives is predictable.
- Less code owned by us to make an adapter safe.

## Considered options

- Fastify through `@nestjs/platform-fastify`, version 12.6.3 (registry read 2026-12-14)
- Express through `@nestjs/platform-express`, version 12.6.3 (registry read 2026-12-14)
- The Node adapter, `@nestjs/platform-node`, version 12.6.3 (registry read 2026-12-14)
- Plain Fastify, plain Express, Hono and FastAPI as frameworks in place of NestJS

## Decision outcome

Chosen option: Fastify, because it is the adapter the product already runs, and because in the runs of this record no row against it is large enough to pay for a switch while the rows for it (lowest peak memory with eight parallel uploads, a parser that refuses a body with `__proto__` keys and validates a body schema, correct decoding of a UTF-8 file name) are measured. The lead that the plan expected on a small GET was not reproduced (Q29), and a gap in the product's own enforcement was found (Q14, Q15), which is a finding about DT-055 and not about the adapter.

- Deciding difference, Q6 and Q24: the lowest peak memory with eight parallel uploads, and a parser that answers 400 to a body with `__proto__` keys where the Express adapter passes it with 200.
- Deciding difference, Q18: Fastify decodes a UTF-8 file name correctly; the Express and Node adapters hand the handler the raw bytes read as Latin-1.
- What would make us revisit: a measured cost of Fastify's encapsulated plugin model on the upload limits (DT-055), a failure of the idempotency or storage package on Fastify (DT-040), or a build problem in the TypeScript build (DT-001).

### Consequences

- Good, the lowest peak memory with eight parallel uploads in both profiles (Q6).
- Good, a body schema and a response schema are enforced by the framework (Q22, Q23), and a body with `__proto__` keys is refused (Q24).
- Good, a UTF-8 file name arrives decoded (Q18).
- Bad, the framework's upload interceptor alone stops no oversized or slow upload on any adapter (Q1, Q3, Q4, Q5), so the enforcement code is ours on every adapter.
- Bad, the product's current enforcement is the declared length check, the multipart size limit and the ceiling stream only: with a keep-alive client the server still reads the whole declared body, an endless chunked body is read in full, and no header or request timeout is set (Q14, Q15, Q16).
- Bad, Fastify passes NUL, ESC, BEL and DEL in a file name to the handler and cuts the name at CR LF and at a double quote, so a rule in the handler has to refuse control characters (Q17).
- Bad, the OpenAPI interface package refuses to start on Fastify without `@fastify/static` (Q25), and the response schema stripping that Fastify applies does not exist on Express, which makes a later switch silent (Q22).
- Bad, Fastify's default request timeout is 0, so a request that has started is never cut by the server's own limit (Q16).

### Measured rows for the choice

- Q6 Fastify: the lowest peak resident memory with eight parallel uploads in both profiles.
- Q24 Fastify: a body with `__proto__` keys and an empty JSON body are refused with 400.
- Q22 Fastify: a response schema removes a field the route does not list.
- Q23 Fastify: a body schema refuses a body without the required field and coerces a number to the string the schema asks for.
- Q18 Fastify: a Cyrillic file name reaches the handler decoded.

### Measured rows against the choice

- Q17 Fastify: control characters in a file name reach the handler, where the Express and Node adapters refuse them with 400 in the parser.
- Q25 Fastify: the OpenAPI interface does not start without `@fastify/static`.
- Q16 Fastify: the request timeout default is 0 where the other two adapters default to 300000 milliseconds.
- Q29 Fastify: the lead on a small GET was shown in one run of three, so it is not a reason for the choice.
- Q24 Fastify: 404 to a trailing slash and to another letter case, and 415 to `application/xml` and to a bare octet stream, where the Express adapter answers 200; a client or a test that asserts those statuses changes with the adapter.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-055; the plugin and hook model (Fastify's encapsulated plugins against Express middleware) decides where the upload limits hook into the parser
- D2: exposed (no); ticket: DT-063; HTTPS terminates outside this repository, where the API speaks plain HTTP/1.1 in the compose stack
- D3: exposed (no); ticket: DT-063; a reverse proxy belongs to a deployment outside this repository
- D4: exposed (no); ticket: DT-063; HTTP/2 is not spoken by the API in the compose stack
- D5: exposed (no); ticket: DT-063; compression is not enabled by the API
- D6: exposed (yes); ticket: DT-001; the TypeScript build of the API on each adapter was not run
- D7: exposed (yes); ticket: DT-061; uploads of 25 MiB under load were not run on any adapter
- D8: exposed (yes); ticket: DT-040; the official idempotency and storage packages were not run on Fastify
- D9: exposed (no); ticket: DT-001; plain Fastify, plain Express, Hono and FastAPI were not run, because the framework is fixed

### Decision

The product keeps Fastify. The rows that favour it and the rows against it are listed below with the ids of the results table; the choice rests on Q6, Q18, Q22, Q23 and Q24 for it, weighed against Q16, Q17, Q25 and the cost of a later switch.

### Rows for

Q6 the lowest peak memory with eight parallel uploads in both profiles; Q18 decoded UTF-8 file names; Q22 and Q23 a response schema and a body schema enforced by the framework; Q24 a body with `__proto__` keys and an empty JSON body refused with 400.

### Rows against

Q16 a request timeout default of 0; Q17 control characters in a file name reach the handler; Q25 the OpenAPI interface needs `@fastify/static`; Q29 no consistent lead on a small GET, so the speed of Fastify on a small request is not a reason; Q24 statuses that differ from the Express adapter, which matters to a later switch.

### Exposure

The differences no run measured are D1 to D9. This product is exposed to the plugin and hook model through the upload limits (DT-055), to uploads of 25 MiB under load (DT-061), to the TypeScript build (DT-001) and to the two unverified packages (DT-040). It is not exposed to HTTPS, a reverse proxy, HTTP/2 or compression in the compose stack, where the API speaks plain HTTP/1.1; those belong to a deployment outside this repository and are unknown there.

### Chosen Fastify

Fastify is the adapter of the API and the one the product's integration tests run on. The Express adapter and the Node adapter stay possible: nothing in the rows above makes either unusable, and the cost of a switch is stated under Adapter only behaviour.

### Interceptor alone

The framework's upload interceptor with a file size limit stops nothing early on any of the three adapters. Each answers 413 only after it has read the whole declared body (Q1, Q2) or the whole chunked body (Q3). A slow header is cut after more than a minute and a slow body that is valid is accepted after a minute (Q4, Q5). Every limit that has to act before the body is read is code of ours on every adapter.

### Enforcement parts

The enforcement profile of the probe has three parts. The first checks the declared length before the framework sees the request and refuses with 413 without reading the body. The second counts the bytes read from the socket, beside the http parser, and refuses at the cap plus 4 KiB of framing. The third sets the server's header timeout to 5 seconds, request timeout to 20 seconds and connection checking interval to 1 second. After an early answer the socket is paused and destroyed after 3 seconds. The profile is probe code in `tools/probes/http-adapter/server.js`. The product contains only the first part, in the controller, and the size limit of the parser with the ceiling stream (Q14, Q15, Q16); the other two parts are not in the API.

### Ablation

Removing one part at a time shows what each does. Without the declared length check the server reads 26.3 MB of the 100.0 MB body, because the byte counter cuts it (Q11). Without the byte counter an endless chunked body is read in full (Q12). Without the timeouts a slow header is cut at 90.0 seconds and a slow body is accepted (Q13). With all three the figures of Q7 to Q10 hold.

### Non ASCII names

A file name that is not ASCII arrives as the raw bytes read as Latin-1 on the Express and Node adapters. On Fastify the same name arrives decoded (Q18). The plan expected all three adapters to decode it wrongly; the run does not show that for Fastify. The parser option meant to change the decoding was not run.

### Connection close

A client that sends `Connection: close` and keeps sending after an early refusal may not receive the status. In the enforcement profile the client saw 413 on Fastify and on the Node adapter and no status on Express, and in each case the server had read at most 0.1 MB (Q19). The property a ticket can assert is the number of bytes the server read, and the status the client saw is secondary.

### Grace period

After an early answer the enforcement profile holds the socket paused for 3 seconds and then destroys it, so a client that is still sending has time to read the answer. The connection of a keep-alive client closed 3.0 to 3.1 seconds after the answer (Q20). A measured cost in held connections under the attack suite would shorten it.

### Stream shutdown

A process with an open event stream does not exit on SIGTERM with the shutdown hooks alone, on either adapter. With `forceCloseConnections` it exits at once and a request in flight is cut. With the streams ended in `BeforeApplicationShutdown` it exits when the request in flight has finished, which answered 200 (Q21). The product has no event stream today, so the rule is not exercised; DT-044 owns it if a stream is added.

### Adapter only behaviour

A response schema declared on a route removes unlisted fields on Fastify and is ignored on Express, where the field reaches the client (Q22). A body schema validates and coerces on Fastify and is ignored on Express (Q23). A field hidden by a response schema would therefore reach clients without an error after a switch to another adapter, and statuses for malformed input differ (Q24), so a client or a test that asserts them would change. That is the cost of a later switch.

### Unverified on Fastify

The official idempotency package and the official storage package were not run on Fastify in these probes. The idempotency package is a dependency of the API that no source file imports today. Each is an acceptance line with tests in the ticket that owns it (the idempotency package in DT-040 A2, the storage package under a real upload in DT-040 A1), and both stay unverified until those tests exist.

### Questions

The questions the runs asked, with their ids in the table below: Q1 to Q5 the framework's interceptor alone against a declared body, the same with `Connection: close`, an endless chunked body, slow headers and a slow body; Q6 eight parallel uploads against four slots; Q7 to Q10 the same attacks with the enforcement profile; Q11 to Q13 the ablation; Q14 and Q15 the probe's hand-written copy of the API's upload path (not the API's own code: a 25 MiB cap against the API's 27 MiB default, and a Transform of the probe in place of the API's `CeilingStream`, so the rows show the shape of the product's limits and not its exact bytes); Q16 the timeout settings; Q17 and Q18 file names; Q19 and Q20 the client that closes and the grace period; Q21 shutdown; Q22 to Q25 the differences only Fastify has and the package friction; Q26 to Q28 the rows the adapters share; Q29 load; Q30 and Q31 the MCP endpoint.

### Depth differences

In the order of their consequence for this product: shutdown with an open stream (Q21); behaviour only Fastify has (Q22, Q23); statuses and error bodies for malformed input (Q24); packages (Q25); load (Q29). The rows both adapters share are resume with `Last-Event-ID`, disconnect detection, 200 concurrent stream clients and backpressure with descriptor release on a 200 MiB download (Q26 to Q28).

### Not measured

The plugin and hook model, HTTPS, a reverse proxy, HTTP/2, compression, a TypeScript build and uploads of 25 MiB under load. They are D1 to D7 below, and the exposure of this product to each is under Exposure to differences not measured.

## Pros and cons of the options

### Fastify

- Good, the lowest peak memory with eight parallel uploads (Q6), schema validation and a refusal of `__proto__` keys (Q23, Q24), decoded UTF-8 file names (Q18).
- Bad, control characters in a file name reach the handler (Q17), the OpenAPI interface needs one more package (Q25), and the request timeout default is 0 (Q16).

### Express adapter

- Good, control characters in a file name are refused in the parser (Q17), and the OpenAPI interface starts without extra packages (Q25).
- Bad, a UTF-8 file name arrives decoded as Latin-1 (Q18), a body with `__proto__` keys is accepted with 200 (Q24), and no schema is enforced (Q22, Q23).
- Rejected because: its rows for it are the file name rule and the documentation route, both small, and its rows against it (Q18, Q22, Q23, Q24) are what the product would have to rebuild; the product already runs Fastify, so a switch would also change every status listed in Q24.

### Node adapter

- Good, the same refusal of control characters in a file name as the Express adapter (Q17), and no third-party framework in between.
- Bad, a UTF-8 file name arrives decoded as Latin-1 (Q18), and the MCP endpoint was run on it in the probe only, not with the product's tools (Q30).
- Rejected because: it was run against the same attacks and showed no row that Fastify lacks beyond the file name rule, while it has the file name decoding of Q18; it has not been run with the packages the product uses (D8).

### Plain Fastify, plain Express, Hono and FastAPI

- Rejected because: the backend framework is NestJS and is not in question, and none of them was run; FastAPI would also add a second runtime next to the TypeScript worker.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Does the interceptor alone stop a declared 100.0 MB body early (cap 25 MiB) | all three | 413 on each, but the server read 100.0 MB on each; answered after 0.3, 0.8 and 1.5 seconds, with load 19.21, 33.94 and 27.28 | http-adapter/run-output.txt:profile=framework attack=declared load |
| Q2 The same with Connection: close | all three | 413 after 0.4, 1.1 and 1.1 seconds; the server read 100.0 MB on each | http-adapter/run-output.txt:profile=framework attack=declared-close |
| Q3 Does the interceptor alone stop an endless chunked body (268.4 MB offered) | all three | 413 only after the server read 268.5 MB, after 1.4, 3.3 and 2.9 seconds | http-adapter/run-output.txt:profile=framework attack=chunked |
| Q4 Slow headers, one line per second, with the framework's limits only | all three | 408 after 71.8, 72.6 and 72.2 seconds | http-adapter/run-output.txt:profile=framework attack=slow-headers |
| Q5 A valid body of 6281 bytes read over a minute, with the framework's limits only | all three | accepted with 201 after 60.5, 60.2 and 60.2 seconds | http-adapter/run-output.txt:profile=framework attack=slow-body |
| Q6 Eight parallel uploads of 21.0 MB against four slots, peak resident memory in MiB | all three | interceptor only: 205 on fastify, 250 on express, 248 on node; enforcement profile: 229, 251, 256; statuses 201x4,503x4 on each | http-adapter/run-output.txt:profile=framework attack=parallel; http-adapter/run-output.txt:profile=enforced attack=parallel |
| Q7 Enforcement profile, declared 100.0 MB body | all three | 413 after 0.0, 0.1 and 0.0 seconds; the server read 0.1 MB on each | http-adapter/run-output.txt:profile=enforced attack=declared load |
| Q8 Enforcement profile, endless chunked body | all three | 413 after 0.2, 0.8 and 0.4 seconds; the server read 26.3 MB while the client wrote 30.5, 30.7 and 30.9 MB | http-adapter/run-output.txt:profile=enforced attack=chunked |
| Q9 Enforcement profile, slow headers | all three | 408 after 5.4, 5.8 and 5.2 seconds | http-adapter/run-output.txt:profile=enforced attack=slow-headers |
| Q10 Enforcement profile, slow body | all three | 408 after 20.9, 20.9 and 20.0 seconds, with 2258, 2258 and 2158 bytes read | http-adapter/run-output.txt:profile=enforced attack=slow-body |
| Q11 Ablation: the declared length check removed, declared 100.0 MB body | all three | 413 after 0.7, 0.8 and 0.6 seconds; the server read 26.3 MB, cut by the byte counter | http-adapter/run-output.txt:profile=no-declared attack=declared load |
| Q12 Ablation: the byte counter removed, endless chunked body | all three | the server read 268.5 MB of the 268.4 MB offered; 413 after 3.5, 4.1 and 2.2 seconds | http-adapter/run-output.txt:profile=no-counter attack=chunked |
| Q13 Ablation: the timeouts removed, slow headers and slow body | all three | slow headers 408 after 90.0 seconds on each; slow body accepted with 201 after 60.3, 60.1 and 60.2 seconds | http-adapter/run-output.txt:profile=no-timeouts attack=slow |
| Q14 The probe's hand-written copy of the API's upload path (multipart plugin, declared check, a ceiling Transform of the probe; the copy caps at 25 MiB where the API's default is 27 MiB, and uses its own Transform and not the API's `CeilingStream`), declared body and chunked body | fastify | declared with keep-alive: 413 after 0.0 seconds but 100.0 MB read; with Connection: close 0.1 MB read; endless chunked: 268.5 MB read, 413 after 0.7 seconds | http-adapter/run-output.txt:profile=product attack=declared load; http-adapter/run-output.txt:profile=product attack=declared-close; http-adapter/run-output.txt:profile=product attack=chunked |
| Q15 The probe's copy of the API's upload path (differences as in Q14), slow headers and slow body | fastify | slow headers 408 after 72.4 seconds; slow body accepted with 201 after 60.2 seconds | http-adapter/run-output.txt:profile=product attack=slow |
| Q16 Server timeouts as started, in milliseconds | all three | header timeout 60000 on each; request timeout 0 on fastify and 300000 on express and node; checking interval 30000 | http-adapter/run-output.txt:profile=framework pid_start_recorded |
| Q17 Control characters, CR LF and a double quote in a file name | all three | NUL: 201 on fastify, 400 on express and node; CR LF: 201 on fastify with the name cut, 400 on the others; double quote: 201 on all three with the name cut or empty | http-adapter/run-output.txt:12; http-adapter/run-output.txt:16; http-adapter/run-output.txt:17; http-adapter/run-output.txt:27; http-adapter/run-output.txt:31; http-adapter/run-output.txt:32; http-adapter/run-output.txt:42; http-adapter/run-output.txt:46; http-adapter/run-output.txt:47 |
| Q18 A Cyrillic file name sent as UTF-8 | all three | 201 on each; decoded on fastify, delivered as raw bytes read as single-byte characters on express and node | http-adapter/run-output.txt:11; http-adapter/run-output.txt:26; http-adapter/run-output.txt:41 |
| Q19 Enforcement profile, declared body with Connection: close | all three | the server read 0.1, 0.0 and 0.1 MB; the client saw 413 on fastify and node and no status on express | http-adapter/run-output.txt:profile=enforced attack=declared-close |
| Q20 Enforcement profile, how long the connection of a keep-alive client stays after the answer | all three | closed after 3.0, 3.1 and 3.0 seconds | http-adapter/run-output.txt:profile=enforced attack=declared load |
| Q21 Shutdown with an open event stream and a 5 second request in flight (depth run) | fastify and express | hooks alone: no exit within 15 seconds on either; forceCloseConnections: exit after 0.06 and 0.09 seconds and the request cut; streams ended in BeforeApplicationShutdown: exit after 4.70 and 4.61 seconds with the request answered 200 | http-adapter/depth-output.txt:shutdown adapter=fastify; http-adapter/depth-output.txt:shutdown adapter=express |
| Q22 A response schema on a route (depth run) | fastify and express | status 200 on both; the unlisted field is removed on fastify and reaches the client on express | http-adapter/depth-output.txt:response-schema adapter |
| Q23 A body schema on a route (depth run) | fastify and express | a body without the required field: 400 on fastify, 200 on express; the number 5 for a string field: coerced to a string on fastify, left a number on express | http-adapter/depth-output.txt:body-schema |
| Q24 Malformed input on Fastify: xml, empty body, proto keys, malformed JSON, bad percent encoding, trailing slash, other letter case, octet stream | fastify | 415, 400, 400, 400, 200, 404, 404, 415 | http-adapter/depth-output.txt:malformed-input adapter=fastify |
| Q24 Malformed input on Express, same eight requests | express | 200, 200, 200, 400, 200, 200, 200, 200 | http-adapter/depth-output.txt:malformed-input adapter=express |
| Q25 The OpenAPI interface package without @fastify/static, and the throttler guard (depth run) | fastify and express | fastify does not start: the process exits with code 1 naming @fastify/static; express starts and serves the documents with 200; the throttler guard answers 200 on both | http-adapter/depth-output.txt:openapi-interface adapter; http-adapter/depth-output.txt:throttler-guard adapter |
| Q26 Resume with Last-Event-ID, disconnect detection (depth run) | fastify and express | the ids after the given one arrive without a gap, 6 to 10, on both; one open stream is seen and then closed on both, with 0 open after | http-adapter/depth-output.txt:last-event-id adapter; http-adapter/depth-output.txt:disconnect-detection adapter |
| Q27 200 concurrent stream clients (depth run) | fastify and express | 200 open during and 0 open after; descriptors 25, 225 and 25 on both | http-adapter/depth-output.txt:concurrent-streams adapter |
| Q28 A 200 MiB download that the client stops reading, then aborts (depth run) | fastify and express | 6.4 and 4.3 MiB generated while stalled, resident memory growth 1 and 0 MiB, descriptors 25, 26 and 25 after the abort on both | http-adapter/depth-output.txt:download-backpressure adapter |
| Q29 Small GET, requests per second in three interleaved rounds, 32 concurrent (depth run, load average 26.21 to 26.94) | fastify and express | express 680, 367, 594 and fastify 572, 638, 335: fastify ahead in one round of three | http-adapter/depth-output.txt:case=small-get |
| Q29 Validated POST, 32 concurrent (load average 26.12 to 28.36) | fastify and express | express 555, 565, 1224 and fastify 620, 622, 1727: fastify ahead in three rounds of three | http-adapter/depth-output.txt:case=validated-post |
| Q29 Multipart upload of 5 MiB, 4 concurrent (load average 26.04 to 29.27) | fastify and express | express 14, 10, 18 and fastify 22, 18, 58: fastify ahead in three rounds of three, with the ranges of the first two rounds close | http-adapter/depth-output.txt:case=multipart-5mib |
| Q30 The MCP endpoint behind the probe's own token guard (not the product's: the probe's guard answers 401 for a blocked account's token, the product answers 403 `account_blocked`, see record 0008), one client over three adapters | fastify, express and node | 401 with a Bearer challenge for no token, a wrong token and a blocked account's token; 403 for a foreign origin; unknown method answered with the JSON-RPC error code -32601; client outputs identical: 3 of 3 | mcp-adapters/client-fastify.txt:no token; mcp-adapters/client-fastify.txt:wrong token; mcp-adapters/client-fastify.txt:blocked account; mcp-adapters/client-fastify.txt:foreign origin; mcp-adapters/client-fastify.txt:unknown method; mcp-adapters/comparison.txt:identical |
| Q31 The MCP endpoint, valid tokens | fastify, express and node | initialize accepted, the tool list holds the one probe tool, and a tool call receives the caller's account: the first account for the first token and the second account for the second token | mcp-adapters/client-fastify.txt:initialize with; mcp-adapters/client-fastify.txt:tools listed; mcp-adapters/client-fastify.txt:tool call |

## Not tested

- The plugin and hook model, HTTPS, a reverse proxy, HTTP/2 and compression.
- A TypeScript build of the API on each adapter.
- Uploads of 25 MiB under load.
- The official idempotency and storage packages on Fastify, and the cookie, secure session and security headers packages.
- The parser option meant to change the decoding of non-ASCII file names.
- Time limits above one minute for a slow body, so the effect of the request timeout default of Q16 is not shown beyond 60 seconds.
- Plain Fastify, plain Express, Hono and FastAPI.
- Any run on a quiet machine: both runs were made on a shared machine, with the load average beside every timing line.

## Known differences not measured

- D1: the plugin and hook model, Fastify's encapsulated plugins against Express middleware.
- D2: HTTPS.
- D3: a reverse proxy in front of the API.
- D4: HTTP/2.
- D5: compression.
- D6: a TypeScript build of the API on each adapter.
- D7: uploads of 25 MiB under load.
- D8: the official idempotency and storage packages on Fastify.
- D9: the frameworks that would replace NestJS.

## Reproduce

Two probe directories hold the runs behind the rows above: `tools/probes/http-adapter` for the attack run and the depth run, and `tools/probes/mcp-adapters` for the MCP endpoint.

- Run `tools/probes/http-adapter/run.sh`
- Run `tools/probes/http-adapter/run.sh --depth`
- Run `tools/probes/mcp-adapters/run.sh`

The committed output is in each directory's output/ folder. The attack run takes about forty minutes, most of it the slow attacks against the profile with the framework's limits only. The scripts refuse to start while the load average is above 20. Timings are compared as ranges with the load average beside them; byte counts and statuses are compared exactly. The run needs Node, npm and network access for `npm ci` in the probe directory. Package versions were taken from the registry: registry read 2026-12-14.

## Links

- Record 0007, progress delivery
- Record 0008, the MCP door, which cites `tools/probes/mcp-adapters` under its own Links
