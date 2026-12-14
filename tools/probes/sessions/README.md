# Probe: sessions

Measures how many seconds a request is still accepted after the account is blocked and after sign-out, for a server-side session and for a short-lived signed token, and what the session costs per request. Feeds record 0009.

Rerun: `tools/probes/sessions/run.sh` (needs Node 24 and npm; no Docker, no database). The committed output of the last run is `output/run-output.txt`; the run takes about one minute once the load average is under 20 (the script waits up to ten minutes for that).

Versions: esbuild 0.25.12.

## What it does

- Option A, the server-side session, is the real `packages/auth` code. The script bundles `packages/auth/src/index.ts` with esbuild (the shared error text is aliased to `packages/shared-types/src`) and calls `createAuth` the way `apps/api/src/index.ts` does, with only the database address. The `pg` package is replaced in the bundle by `pg-shim.cjs`, an in-memory stand-in that answers the six SQL strings the account store sends and refuses any other statement. A block sets `blocked_at` on the account row, as an operator would; the application role cannot, only the migrator can.
- Option B, the short-lived signed token, is a model written in `probe.mjs`: an HMAC-SHA256 over a payload with an expiry, checked by signature and expiry alone, no database read. The repository has no such code. The token lifetime of the run is 10 seconds; the seconds accepted after a block or a sign-out are bounded by the lifetime, so the row scales with whatever lifetime a deployment would pick.
- Option C, a hosted identity provider, is not run.
- Every 100 ms the script asks again until the request is refused, and prints the seconds from the block (or sign-out) to the first refusal.
- Part C counts the queries the auth package sends per request (the shim counts them) and the mean time per request over 300 requests.

## Limits of what was measured

- The database is a shim, not PostgreSQL. The logic that decides acceptance (session lookup, expiry, audience, the block-check cache) is the repository's code; the SQL it sends is not executed by a real database. The query counts are exact for the code; the milliseconds per request are a floor, since a real database adds a network round trip and a query for each counted query.
- Timings are from a shared machine; a rerun is accepted within 1 second of a quoted time.
- One API process. With several processes the cache of the session option is per process and each would hold its own copy.
- The sign-in password hashing is not measured.
- The personal access token path (`resolveToken`) is a separate function that reads the account on every call; it is not run here.
