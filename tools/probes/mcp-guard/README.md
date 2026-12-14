# Probe: mcp-guard

Drives a guarded MCP endpoint with the official client library, once per protocol era the library can negotiate, and prints eight rows per era. Feeds record 0008.

Rerun: `tools/probes/mcp-guard/run.sh` (needs Node and npm; refuses to start when the load average is 20 or above). The committed output of the last run is `output/run-output.txt`. The script starts one server process, records its process id with its start time, and stops only the process that record matches.

## What the server is

`server.ts` is a minimal Nest application on the Fastify adapter that mounts `@nestjs/mcp` 1.0.0 with the same options as `apps/api/src/mcp/mcp.module.ts` (the local-origin allow list of `@modelcontextprotocol/server`) and the three tool names of the product. Copied in meaning from the product, each from the file named:

- the global default-deny guard and `bearerTokenOf`: `apps/api/src/auth/auth.guard.ts`;
- the order of checks of a token (prefix, hash lookup, revoked, expired, blocked account): `Auth.resolveToken` in `packages/auth/src/auth.ts`;
- the filter that adds `WWW-Authenticate: Bearer` to a 401: `apps/api/src/auth/auth-error.filter.ts`;
- the status table (`unauthenticated` 401, `account_blocked` 403): `packages/shared-types/src/errors/auth.ts`.

What differs, and why the probe cannot stand in for the product's own tests: the accounts and tokens are in memory (the product reads a database on every call), the tools return the identity of the caller instead of calling the intake port, and the guard is a copy, not the product's class, because the product's modules need the workspace packages and a database. The product's own proof is `apps/api/src/mcp/mcp.int.spec.ts` and `live.int.spec.ts`.

## What the run asks, per era

1. A request with no token.
2. A request with an unknown token.
3. A request with the token of a blocked account.
4. A request with a valid token and a hostile `Origin`.
5. The official client's `initialize` (or, for the modern era, its pinned `server/discover` connect) with a valid token.
6. The official client lists the tools.
7. A raw `tools/call` with a chosen JSON-RPC id, the reply decoded (JSON body or one event of a stream) and matched by id, with the caller's identity in it.
8. A second account, through the official client, receives its own identity.

The eras are read from the client library on the day: the five revisions of its `SUPPORTED_PROTOCOL_VERSIONS` (negotiated by `initialize`) and the modern revision from which it negotiates by `server/discover` (not exported; read from the library source).

## Limits of what was measured

- A real editor client is not part of this probe; that belongs to the live run of the MCP server.
- Authorization by OAuth is not exercised; the product does not implement it.
