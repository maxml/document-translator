---
status: accepted
deciders: the project author
date: 2026-12-14
confidence: medium
---
# 0008 MCP door: streamable HTTP with personal access tokens through the official NestJS package

## Context and problem statement

The brief requires an MCP server that a clean editor can connect to from the README alone. The service has one kind of client: a developer's own editor or agent acting for the developer's own account. The door has to refuse a caller that has no valid token, and a blocked account has to lose access on its next call, as it does on the web door.

What the code does today, read from the repository on the day of this record. The MCP endpoint is a route of the NestJS API on the Fastify adapter, mounted by `NestMcpModule.forRoot` from the package `@nestjs/mcp` (1.0.0, registry read 2026-12-14) on `@modelcontextprotocol/server` (2.5.0, registry read 2026-12-14), with the package's allow list of local origins plus the hostnames of `MCP_ALLOWED_ORIGINS`. The package's own `auth` option, which makes the endpoint an OAuth resource server, is not used. Authentication is the API's one global guard, `AuthGuard` in `apps/api/src/auth/auth.guard.ts`, which runs on the MCP route like on every route and accepts `Authorization: Bearer dtp_...` as a second credential for the user audience. The tools are one provider class, `TranslatorTools`, with three tools that call the same intake port as the REST controller.

## Decision drivers

- A clean editor connects from the README alone, with a header it already supports.
- A blocked account is refused on the next call, on the MCP door as on the web door.
- Claim only what the specification says about authorization.
- Use the official NestJS package for MCP, although it is new.
- Few moving parts: no authorization server to run.

## Considered options

- Streamable HTTP through `@nestjs/mcp` with a bearer personal access token checked by the API's guard
- Standard input and output (stdio) with a local process
- A hand-written handler on the protocol SDK `@modelcontextprotocol/server`
- OAuth, as the specification describes it, through the package's `auth` option

## Decision outcome

Chosen option: streamable HTTP through the official NestJS package, with a bearer personal access token that the API's guard checks, because in the run of the guard with the official client the refusals, the handshake, the tool list, the tool call and the per-account identity behaved as stated in every protocol era the client library can negotiate. The other three options were not run.

- Deciding difference, Q1 to Q8: one guard in front of the endpoint refuses the cases it should and lets the official client through, for the five legacy revisions of the library and for the modern revision.
- What would make us revisit: a client that supports only the OAuth flow and has to connect, or a need for scopes narrower than the account.

### Consequences

- Good, the endpoint is an ordinary Nest route, so the global default-deny guard runs on it and a new route cannot be left open by omission.
- Good, the same function that resolves a session resolves a token, so a block takes effect on the next call on both doors.
- Bad, a token in a configuration file is a long-lived secret on the person's disk, with no scope narrower than the account.
- Bad, a client that supports only the OAuth flow cannot connect.
- Bad, a blocked account is answered 403 and not 401 (Q3), so a client that treats only 401 as "ask for a new token" shows a different message for it. DECISIONS.md states 401 for a blocked account; the measured answer is 403 and the record follows the measurement.

### Measured rows for the choice

- Q1: no token is refused with 401 and the challenge `Bearer`, in every era.
- Q2: an unknown token is refused with 401 and the same challenge.
- Q4: a valid token with a foreign `Origin` is refused with 403.
- Q5: the official client's handshake is accepted with a valid token, in every era.
- Q6: the official client lists the three tools.
- Q7: a tool call is answered with the result decoded and matched by its id.
- Q8: a second account receives its own identity.

### Measured rows against the choice

- Q3: the token of a blocked account is refused with 403 and the code `account_blocked`, not with 401.
- Q9: the run uses an in-memory account store and a copy of the guard, so it shows the guard's logic and the package's behaviour, and not the product's database read on every call.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-066; a real editor client against the endpoint
- D2: exposed (yes); ticket: DT-042; the product's own guard and database read on every call, which the run replaces by a copy
- D3: exposed (no); ticket: DT-042; stdio, a hand-written handler on the protocol SDK and OAuth, none of which was run

### Spec claim

What the specification says, from its text for the revision 2025-11-25 fetched on 2026-12-14 from modelcontextprotocol.io: "Authorization is OPTIONAL for MCP implementations." When it is supported, "Implementations using an HTTP-based transport SHOULD conform to this specification" and "Implementations using an STDIO transport SHOULD NOT follow this specification, and instead retrieve credentials from the environment." The specified scheme is OAuth (a draft of its version 2.1) with the protocol's protected resource metadata: the text says servers MUST implement that metadata, and "Invalid or expired tokens MUST receive a HTTP 401 response."

So this record claims that authorization is optional for a server and that the specified scheme is OAuth. It does not claim that a bearer personal access token follows the specification: it does not, and a server that wants to follow the SHOULD for HTTP would need an authorization server and the metadata. The product answers 401 with the plain `Bearer` challenge and no `resource_metadata` parameter.

### Token scheme

Our scheme is a bearer personal access token checked by a guard, not OAuth. A signed-in person creates a token (`POST /tokens`, a session is required); the plaintext, the fixed prefix `dtp_` and 256 random bits, is shown once and only its SHA-256 is stored. The person puts it into the editor's configuration as `Authorization: Bearer <token>`. On every request the guard looks the token up by hash, refuses an unknown, revoked or expired one with 401 and the challenge `Bearer`, reads the account's block state from the database without a cache and refuses a blocked account with 403 `account_blocked`, and resolves the account that every tool then acts for. A token is accepted for the user audience only, and a token calling `/tokens` is refused. Tokens expire after 30 days.

### Eras tested

The client library is `@modelcontextprotocol/client` (2.5.0, registry read 2026-12-14). On the day of the run it exports five protocol revisions that it negotiates by the `initialize` handshake (its latest, 2025-11-25, and four older ones) and it negotiates a modern revision, 2026-07-28, by `server/discover`, which it does not export and which was read from its source. The run drove the endpoint once for each of the six revisions and printed eight rows for each. In the quoted run all six were accepted by the package's server side. The product's own live test runs the client at the version it negotiates by default, not at every revision.

### File transfer

A model cannot emit a binary file as a tool argument, and a long text would not fit an editor's limit on a tool call. So the tool never carries a file. Short Markdown goes inline as `text`. For a file on disk, `translate_document` returns a `curl` command for `POST /jobs` with a fresh `Idempotency-Key`, the languages and the header `Authorization: Bearer $DOCUMENT_TRANSLATOR_TOKEN`; the command, run by the editor's agent from its shell, uploads the file, and the secret does not pass through a tool answer. A result is the mirror: text up to 50000 bytes inline, otherwise a `curl` command that downloads the output. A PDF always travels by the two commands.

### Tool surface

Three tools: `translate_document` starts a job and returns its id at once, because a translation takes minutes; `get_translation` reads the state and the result; `list_translations` finds earlier jobs. They are one provider class over the intake port that the REST controller also calls, so a refusal reads the same on both doors, and a tool is added only when a call of the intake port has no tool. This reason is a design statement read from the code and DECISIONS.md and no run measured it.

## Pros and cons of the options

### Streamable HTTP through the official package with a personal access token

- Good, a clean editor needs only a header (Q5 to Q8).
- Bad, a long-lived secret on disk and no narrower scope (Consequences).

### Standard input and output with a local process

- Good, the specification says an stdio server takes credentials from the environment.
- Bad, the service would have to run on the editor's machine, next to a database and a queue it cannot reach (D3).
- Rejected because: the service runs as a stack of containers that the editor reaches over HTTP, not as a local process, and stdio was not run.

### A hand-written handler on the protocol SDK

- Good, no dependency on the NestJS package.
- Bad, the route, the guard and the session handling would be written again beside the API's (D3).
- Rejected because: the official package is the owner's requirement and gives a Nest route that the global guard covers, and the handwritten option was not run.

### OAuth through the package's auth option

- Good, it is the scheme the specification describes, and a client that supports only OAuth could connect.
- Bad, it needs an authorization server, client registration, consent and token refresh (D3).
- Rejected because: the service has one kind of client and both clients named by the brief accept a static header, so the added parts change nothing a reviewer can do with the service, and it was not run.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Is a request with no token refused with 401 and a Bearer challenge, in every era (probe mcp-guard, row 1) | personal access token | 401 with challenge Bearer in all eras | mcp-guard/run-output.txt:row 1 no token |
| Q2 Is an unknown token refused with 401 and a Bearer challenge (row 2) | personal access token | 401 with challenge Bearer in all eras | mcp-guard/run-output.txt:row 2 unknown token |
| Q3 What does the token of a blocked account get (row 3) | personal access token | 403 account_blocked in all eras | mcp-guard/run-output.txt:row 3 blocked account |
| Q4 Is a hostile Origin refused when the token is valid (row 4) | personal access token | 403 in all eras | mcp-guard/run-output.txt:row 4 hostile origin |
| Q5 Does the official client's handshake succeed with a valid token (row 5) | personal access token | negotiated the requested revision in every era | mcp-guard/run-output.txt:row 5 official client initialize |
| Q6 Does the official client list the tools (row 6) | personal access token | the three tools get_translation, list_translations and translate_document in every era | mcp-guard/run-output.txt:row 6 official client lists |
| Q7 Is a tool call's result decoded and matched by its id (row 7) | personal access token | the reply carried the id sent and the caller's identity | mcp-guard/run-output.txt:row 7 tool call |
| Q8 Does a second account receive its own identity (row 8) | personal access token | the second account got its own identity | mcp-guard/run-output.txt:row 8 second account |
| Q9 Which protocol revisions does the client library negotiate on the day | personal access token | the library exports five legacy revisions and negotiates a modern one by server/discover | mcp-guard/run-output.txt:library exports; mcp-guard/run-output.txt:library modern era; mcp-guard/run-output.txt:library LATEST |

## Not tested

- A real editor client against the endpoint; that belongs to the live run of the MCP server.
- The product's own guard class and its database read on every call; the run uses a copy with an in-memory store.
- Stdio, a hand-written handler on the protocol SDK and OAuth through the package's `auth` option.
- The upload command and the download command executed by an agent's shell.
- Tokens with a rate limit per token, which the product does not have.

## Known differences not measured

- D1: a real editor client: behaviour of a specific editor, its configuration format and its handling of a 401 or a 403 were not measured.
- D2: the product's own guard: the copy in the run has the same order of checks, but the database read, the bearer scheme parsing under load and the 503 on a database failure were not measured here.
- D3: the three options that were not run: stdio, a hand-written handler and OAuth.

## Reproduce

Run `tools/probes/mcp-guard/run.sh`. The committed output of the quoted run is under `tools/probes/mcp-guard/output/`. Every row of the results table that quotes a number names, in its Output cell, the lines of the committed output that hold it, as `file:locator` references separated by semicolons.

The run needs Node and npm and refuses to start when the load average is 20 or above (see the first line of the committed output for the load of the quoted run). It starts one server process, records its process id with its start time, and stops only that one. Package versions were taken from the registry: registry read 2026-12-14.

## Links

- DECISIONS.md, "A personal access token for MCP clients, no OAuth" and "The MCP door is three tools on the intake port"
- The comparison of the MCP endpoint across the three NestJS adapters is under `tools/probes/mcp-adapters/`, which record 0001 reproduces
- `apps/api/src/mcp/mcp.int.spec.ts` and `apps/api/src/mcp/live.int.spec.ts`, the product's own proof
- The specification text read: modelcontextprotocol.io, revision 2025-11-25, "Authorization", read 2026-12-14
