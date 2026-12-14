# Probe: http-adapter

Measures the three HTTP adapters that NestJS 12 ships (Fastify, Express and the Node adapter) against the same upload attacks, and the Fastify against Express differences that matter for this product. Feeds record 0001. The MCP endpoint on each adapter is the separate probe `tools/probes/mcp-adapters`.

Rerun: `tools/probes/http-adapter/run.sh` (the attack run, writes `output/run-output.txt`) and `tools/probes/http-adapter/run.sh --depth` (the depth run, writes `output/depth-output.txt`). The script refuses to start when the load average is above 20, installs its dependencies with `npm ci` in this folder, and starts each server as a child process whose pid and start time it records; it stops a child only when both still match. Needs Node 24 and npm.

## What the attack run asks

Each attack is one raw socket client against one server on 127.0.0.1. The line printed per attack gives the bytes the server read from the socket (`socket.bytesRead` at close), the status the client saw, the seconds to the first answer byte and the load average at that moment.

- `declared`: a body of 100 MB with a declared length, offered in full. `declared-close`: the same with `Connection: close`.
- `chunked`: a chunked body that the client offers up to 268 MB and then ends.
- `slow-headers`: header lines at one per second for up to 100 seconds.
- `slow-body`: a valid 6000 byte body at 100 bytes per second.
- `parallel`: eight uploads of 21 MB against a guard that holds four slots; peak resident memory of the server.
- `names`: a valid upload with a hostile file name (NUL, ESC, BEL, DEL, CR LF, a double quote, a Cyrillic name); what the handler saw, as code points.

Profiles:

- `framework`: the adapter's own upload interceptor with a 25 MiB file size limit, nothing else.
- `enforced`: the framework profile plus three parts: a check of the declared length before the body is read, a counter on the request's data events that answers 413 and stops reading at the cap plus 4 KiB, and the server's header timeout (5 s), request timeout (20 s) and connection checking interval (1 s). After an early answer the socket is held 3 seconds and then destroyed.
- `no-declared`, `no-counter`, `no-timeouts`: the enforced profile with one part removed (the ablation).
- `product`: Fastify only. The upload path of `apps/api`: the multipart plugin with a file size limit and a files limit, the declared length check of the jobs controller, a ceiling stream, and the timeouts Node and Fastify default to. `server.js` repeats that code in plain JavaScript because the product is TypeScript built inside a larger workspace; if `apps/api/src/jobs/upload-limit.ts` or `jobs.controller.ts` change, change `productUpload` in `server.js` with them.

The guard that holds four slots and the enforced parts are in `server.js`; they are probe code, written for this run. The product has no slot guard.

## What the depth run asks

`depth/rows.js` starts the same application (`depth/app.js`) on Fastify and on Express: shutdown with an open event stream and a request in flight (three ways), a response schema and a body schema, statuses for malformed input, a body of `application/octet-stream`, the OpenAPI interface package, the throttler guard, resume with `Last-Event-ID`, disconnect detection, 200 concurrent stream clients, backpressure on a 200 MiB download whose client stops reading, and three interleaved load rounds (a small GET, a validated POST, a 5 MiB multipart upload).

## Limits of what was measured

- One machine, shared with other work; every timing line carries the load average. Timings are compared as ranges.
- Loopback only: no TLS, no reverse proxy, no HTTP/2, no compression.
- The load client is a Node script on the same machine as the server, so request rates compare the adapters with each other and not with a deployment.
- Packages not run in the depth run: the cookie and secure session plugins, the security headers package, the official idempotency package and the official storage package.
