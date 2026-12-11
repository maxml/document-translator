---
id: DT-049
title: Issue personal access tokens for the MCP door
status: proposed
priority: P0
size: M
risk: high
epic: EP-05
depends_on: [DT-040, DT-043]
owns: [apps/api/src/tokens/**, packages/auth/src/tokens/**, packages/db/prisma/schema/tokens.prisma, packages/db/prisma/migrations/*_tokens/**, docs/decisions/DT-049.md, docs/prompts/DT-049.md]
must_not_touch: [apps/api/src/mcp/**]
---
## Goal

A signed-in user creates a personal access token, pastes it into the configuration of Claude Code or Cursor, and the MCP server then acts as that user. The token can be revoked, expires, and is useless to anyone who reads the database.

## Context

The brief requires an MCP server that a reviewer configures "from your README alone". DECISIONS.md, "Accounts in the first version": the service has accounts, the MCP door is authorized with the same accounts, and an account that uploads a malicious file is blocked on both doors. ADR 0008 (DT-019) chooses personal access tokens sent as a bearer header over OAuth 2.1 and over an unauthenticated local server: both editors accept a static header, and a token ties every MCP call to an account that can be blocked.

The guard function of DT-043 resolves the principal for every door. This ticket adds the token as a second credential that the same guard accepts, so a blocked account is refused on the MCP door by the same code as on the web door.

A token is also accepted on the REST routes for uploads and jobs. The MCP door needs this: a file travels from the editor to the server through the upload route (DT-042), and the recipe in `docs/mcp.md` (DT-066) creates and uses a token without opening the web interface. Token management itself stays behind a session.

## Acceptance

A1. When a signed-in user creates a token, the system shall return the plaintext once in that response, store only its SHA-256, and generate it from a cryptographically secure source with at least 256 bits of entropy and a fixed recognisable prefix. → test: packages/auth/src/tokens/create.int.spec.ts::the stored row holds a hash, the plaintext is returned once and has the required length

A2. When a request carries a bearer token, the system shall resolve it by hash with a comparison that takes constant time, and shall return the account as the principal through the same guard function the web door uses. → test: packages/auth/src/tokens/verify.spec.ts::lookup is by hash and the final comparison uses the constant-time function

A3. If a token is revoked, expired or belongs to an account with `blocked_at` set, then the system shall refuse the next request that carries it. → test: packages/auth/src/tokens/refuse.int.spec.ts::revoked, expired and blocked-account tokens are refused on the next request

A4. The system shall keep the plaintext of a token out of every log line, error message and trace attribute across create, use and refusal. → test: apps/api/src/tokens/log-capture.int.spec.ts::captured logs of a create, a use and a refusal contain no token plaintext

A5. When a token is used, the system shall update its `last_used_at`, and the list route shall show for each token of the account its name, prefix, creation time, expiry, `last_used_at` and revoked state, and nothing of another account's tokens. → test: apps/api/src/tokens/list.int.spec.ts::the list shows last use after a call and another account sees none of it

A6. If requests with one token exceed the configured rate, then the system shall answer 429 with `Retry-After`, and requests with another token shall be unaffected. → test: apps/api/src/tokens/rate-limit.int.spec.ts::the limit applies per token and carries retry-after

A7. The system shall allow a token to be created, listed and revoked only by a session of its own account, and a token shall not be able to create or revoke tokens. → test: apps/api/src/tokens/authz.int.spec.ts::token routes need a session of the owning account

A8. When a request to `POST /uploads` or to a job route carries a valid bearer token and no session, the system shall resolve the account through the same guard function and serve the request as that account, and a refused token shall get the same answer on these routes as on the MCP endpoint. → test: apps/api/src/tokens/rest-bearer.int.spec.ts::a token uploads a file and creates a job over rest and a revoked token is refused on the same routes

## Test plan

Integration tests run against PostgreSQL with the real guard of DT-043. A4 captures the output of the logger of both apps during the three flows and searches it for the plaintext and for its hash-free prefix plus body.

The token table is a durable record. A5 is its reader test: the list reads `last_used_at` written by a use.

Mutation for A1: store the plaintext column; the create test goes red.

Mutation for A2: compare with string equality; the verify test goes red on the spy for the constant-time function.

Mutation for A3: cache a resolved token for longer than the check interval; the refusal test goes red on the revoked case.

Mutation for A4: log the authorization header on a refusal; the log capture test goes red.

Mutation for A6: key the limiter by address; the rate limit test goes red on the second token.

Mutation for A8: accept the bearer header only on the MCP path; the upload half of the test goes red with 401. Second mutation: resolve the token in the upload controller in place of the guard; the blocked-account case goes red.

A8 runs against the real upload and job routes of DT-040, which this ticket depends on, and DT-042 repeats it in its file transfer test.

## Must not

Store or return a token's plaintext after the create response. Accept a token in a query string. Let a token outlive the block of its account. Give tokens the administrator role's routes.

## Out of scope

The MCP server and its 401 challenge (DT-042). The token command of the MCP recipe (DT-066). The tokens screen (DT-048). OAuth 2.1 for MCP (rejected in ADR 0008; DECISIONS.md, "A personal access token for MCP clients, no OAuth", gives the reason). Scopes per token.

## Open questions

- Default lifetime. Default: 30 days, configurable, with an expiry always set.
- Whether a token may read the event stream. Default: no, the stream is authorized by the session cookie and the MCP door polls the status; an editor client that consumes event streams from a tool would change it.
- Maximum tokens per account. Default: 10 active tokens.
