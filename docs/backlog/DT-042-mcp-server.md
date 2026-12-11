---
id: DT-042
title: Ship the MCP server on the same core as the REST API
status: proposed
priority: P0
size: M
risk: high
epic: EP-05
depends_on: [DT-019, DT-040, DT-045, DT-049, DT-094]
owns: [docs/contracts/mcp-tools.md, apps/api/src/mcp/**, docs/decisions/DT-042.md, docs/prompts/DT-042.md]
must_not_touch: [packages/intake/**, apps/api/src/jobs/**, apps/api/src/uploads/**]
---
## Goal

A document can be translated from Claude Code or Cursor without opening the web interface. The MCP server is a second door onto the same intake functions as the REST API, authorized with a personal access token.

## Context

The brief: "Ship an MCP server exposing the translator, so a document can be translated from Claude Code / Cursor. README gives the exact config and a three-step verification recipe." It also warns that "a tool per REST endpoint is usually the wrong answer" and weighs "MCP tools designed for how someone would actually use them from an editor". The recipe, the script that runs it and the run from a real editor are DT-066; this ticket is the server.

This project requires the official `@nestjs/mcp` package for the server, and the requirement is tested. The input is the same on both doors, a YouTube link or a file. DECISIONS.md, "The user names the source language, detection is the fallback": the source language is an optional field on both doors. DECISIONS.md, "Accounts in the first version": the MCP door is authorized, with the tokens of DT-049.

ADR 0008 (DT-019) decides the transport (stateless Streamable HTTP), the token scheme and how a file travels from the editor to the server. A translation takes minutes, and editors cap the time and the size of a tool result, so starting a translation returns at once and the result is fetched by a second call.

The tool surface follows what a person does in an editor: translate this file or this link, check on it, find the one from earlier. There are three tools and the number does not grow with features: the input schema of the start tool is derived from the request schema of the intake package, so a request field added later (the glossary field of DT-096) appears in the tool without a new tool and without an edit here. Tools are discovered by the generated barrel from `apps/api/src/mcp/tools/<name>.tool.ts`.

A file reaches the server through the one upload route of the product (DT-040), called with the same bearer token (DT-049 A8). The MCP door has no upload code of its own.

## Acceptance

A1. The system shall expose exactly three tools: one that starts a translation from a file or a YouTube link with a target language and an optional source language and returns a job id at once, one that returns the status or the result of a job, and one that lists recent jobs of the account; the start tool's input schema shall be generated from the intake request schema, a large result shall be returned as a link so that every tool output stays under the configured output limit, and if the token's account already has as many jobs in flight as its plan allows, then the start tool shall return the tool error `translations_at_once_limit` with the limit and its value and create no job. → test: apps/api/src/mcp/tools.int.spec.ts::three tools are listed, start returns a job id without waiting, a field added to the request schema appears in the start tool, a large result is a link under the output limit, and a third start for an account on the free plan with two jobs in flight returns translations_at_once_limit and the list tool still shows two; and `node tools/docs/contracts.mjs --check` exits 0 with the boundary `mcp-tools` present, from this ticket's fragment `docs/contracts/mcp-tools.md` (the format of DT-094 A4), which links to the generated tool schemas

A2. The system shall serve the tools with `@nestjs/mcp` and implement every tool by calling the intake package only. → command: `pnpm nx lint api` exits non-zero on the fixture `apps/api/src/mcp/__fixtures__/tool-imports-db.ts` and the architecture test `apps/api/src/mcp/architecture.spec.ts::mcp tools are registered through the nestjs mcp package and import only the intake package and shared types` passes

A3. If a request to the MCP endpoint has no token, an unknown token, a revoked token or a token of a blocked account, then the system shall answer 401 with the header `WWW-Authenticate: Bearer`, and a request with an `Origin` outside the allowlist shall be answered 403. → test: apps/api/src/mcp/auth.int.spec.ts::four bad credentials get 401 with the bearer challenge and a hostile origin gets 403

A4. While 50 calls run concurrently with tokens of two accounts, the system shall return to each call only jobs of its own account, and a job id of the other account shall be answered as not found. → test: apps/api/src/mcp/isolation.int.spec.ts::fifty concurrent calls with two tokens never cross accounts

A5. The system shall be tested by decoding each JSON-RPC response from the event stream and matching its id to the request, with an unknown method answered by error -32601, so that an HTTP 200 alone counts as nothing. → test: apps/api/src/mcp/jsonrpc.int.spec.ts::responses are decoded, ids match and an unknown method returns -32601

A6. When the official client library connects with each protocol version the server advertises, the system shall complete the handshake, list the three tools and answer one call, and a version that is advertised and has no case in the test shall fail it. → test: apps/api/src/mcp/handshake.int.spec.ts::every advertised protocol version completes a handshake, a tool list and a call with the official client

A7. When a file is sent from the editor by the path ADR 0008 chooses, the system shall receive its bytes through `POST /uploads` as the token's account, so that the upload gets the same limits, inspection and error codes as an upload from the browser. → test: apps/api/src/mcp/file-transfer.int.spec.ts::an oversized file and an unsupported type sent with a token get the same codes as with a session

## Test plan

Integration tests run on Jest and start the API as it ships, on the Fastify adapter, with the engine fake; the run in `tools/probes/mcp-adapters/` (ADR 0001) is the earlier evidence that the official MCP package behind the token guard answers the same on that adapter as on the other two. They call the endpoint over HTTP: with raw JSON-RPC for A3 and A5, and with the official client library for A1, A4, A6 and A7.

A6 reads the list of advertised versions from the server and requires one case per version, so a newer protocol era that the server starts to advertise cannot go untested. The run from a real editor is DT-066.

The file attack corpus is run through this door and through REST by DT-062, which asserts equal verdicts; A7 covers two cases here so that the boundary is tested before that suite exists.

Mutation for A1: add a fourth tool file; the tool list assertion goes red. Second mutation: let the start tool answer a refused admission with the id of the newest job in flight; the third-start case goes red on the missing `translations_at_once_limit`.

Mutation for A2: query the jobs table from a tool; the architecture test goes red. Second mutation: serve the endpoint with a hand-written JSON-RPC controller; the same test goes red on the missing package registration.

Mutation for A3: drop the challenge header from the guard's 401; the auth test goes red.

Mutation for A4: read the account from a module-level variable in place of the request context; the isolation test goes red.

Mutation for A5: return HTTP 200 with a JSON-RPC error for a valid call; the decode test goes red where a status-only check would pass.

Mutation for A7: write the transferred file to storage directly; the file transfer test goes red on the oversized case.

## Must not

Add a tool per REST route. Add a tool for a feature that is a field of the request. Hold business logic in a tool. Keep a tool call open until a translation finishes. Accept a file path on the server's file system as input. Return document text of another account under any argument. Add an upload path that bypasses `POST /uploads`.

## Out of scope

Token issuance and the bearer token on REST routes (DT-049). `docs/mcp.md`, the recipe script and the run from an editor (DT-066). The glossary field (DT-096 adds it to the request and DT-026 its second value, and it reaches the start tool through the schema). Chat over MCP. OAuth 2.1 (rejected in ADR 0008; the reason for a personal access token is given in DECISIONS.md, "A personal access token for MCP clients, no OAuth", and A3 keeps the `WWW-Authenticate: Bearer` challenge so a client is told which scheme to send). A stdio transport.

## Open questions

- How a file reaches the server from the editor. Default: the start tool returns the upload URL and the client sends the file to it with one command and the same token, and small Markdown may be passed inline as text. A client that can attach a file to a tool call natively would change it.
- Tool names. Default: `translate_document`, `get_translation`, `list_translations`.
- The output limit. Default: 20000 tokens of text per tool result, below the documented default of the editor client; above it the result is a download link valid for the token's account.
