# Probe: mcp-adapters

Starts the same MCP server behind a bearer token guard on the Fastify, Express and Node adapters of NestJS 12, drives each with the same client, writes one client output file per adapter and compares them byte for byte. Feeds record 0001; record 0008 cites it under Links.

Rerun: `tools/probes/mcp-adapters/run.sh` (refuses to start above load 20; installs its dependencies with `npm ci` in this folder). It prints `client outputs identical: 3 of 3` when the three files are the same. Output: `output/client-fastify.txt`, `output/client-express.txt`, `output/client-node.txt` and `output/comparison.txt`.

## What it runs

- `server.js` builds the server with the official `@nestjs/mcp` module (1.0.0) and one tool class. The guard is the shape of the guard of `apps/api`: it reads `Authorization: Bearer <token>` on every request and answers 401 with a `WWW-Authenticate: Bearer` challenge for a missing token, an unknown token and the token of a blocked account. The account table is three entries in memory; the product reads it from its database. The module is given the library's allowed origins for the local machine, so a foreign `Origin` is refused by the library with 403.
- `client.js` uses the official client library. Cases: no token, a wrong token, a blocked account's token, a foreign origin with a valid token, `initialize`, tool list, a tool call that receives the caller's account, a second account, and an unknown method.

## Limits

The probe checks that the MCP endpoint behaves the same on the three adapters. It does not run the product's tools or its database. The product's own checks of the endpoint are `apps/api/src/mcp/*.spec.ts`. A client that negotiates another protocol version than the library's default was not run here.
