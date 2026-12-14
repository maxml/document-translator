---
status: accepted
deciders: the project author
date: 2026-12-14
confidence: medium
---
# 0009 Sessions: server-side sessions with hashed tokens

## Context and problem statement

A person who signs in stays signed in, and an account that is blocked (an upload confirmed malicious ends with the sender blocked) must stop being served. How quickly a block or a sign-out takes effect is the property that decides between the options.

What the code does, read on 2026-12-14. Sign-in checks the password (scrypt), refuses a blocked account, and creates a random 256-bit token; only its SHA-256 is stored, in the `sessions` table with the account, the audience (`user` or `admin`) and an expiry that defaults to 7 days (`packages/auth/src/auth.ts`, `packages/db/prisma/migrations/20261211120000_accounts`). The token travels in an httpOnly cookie, one name per audience. Every request resolves it through `Auth.resolvePrincipal(token, audience)`: the lookup by hash, the expiry and audience checks, and a check of the account's `blocked_at`. Sign-out deletes the session row. A personal access token (for the MCP door) is read the same way, from its own table, and `resolveToken` reads the account's block state on every call with no cache.

The block check has a cache. `resolvePrincipal` remembers, per account, the time it last saw the account unblocked and skips the account read until `blockCheckIntervalMs` has passed. The option defaults to 15000 in `createAuth` (`packages/auth/src/auth.ts`), and `apps/api/src/index.ts` calls `createAuth` with the database address only, so the running API uses 15000 milliseconds. A block is therefore not seen on the next request of a session: it is seen at the next check, up to 15 seconds later. `DECISIONS.md` and the decision file of the accounts ticket (DT-043) say the default is 0 and that a block is seen on the next check; the code does not match that text, and the probe below measures the code. This record states the measured behaviour.

Three options were compared: server-side sessions with hashed tokens (built), a short-lived signed token, and a hosted identity provider.

## Decision drivers

- A block takes effect on the next request, or within a bound stated in seconds.
- Sign-out ends the session at once.
- A stolen database copy does not hold usable tokens.
- No second service to run for the first version.
- The cost of the check per request is stated.

## Considered options

- Server-side sessions with hashed tokens in the application database
- A short-lived signed token (a self-contained token checked by signature and expiry)
- A hosted identity provider

## Decision outcome

Chosen option: server-side sessions with hashed tokens, because they are the option on which sign-out ends a session at once (0.0 seconds in the run) and a block ends it within a bound the code sets and a deployment can tighten to zero, while a signed token is accepted until it expires whatever happens to the account (10.0 seconds after a block and 10.1 after sign-out with a 10 second lifetime in the run).

What the run shows about the delivered code is weaker than the intent. With the default interval of 15000 the block took effect 15.1 seconds after it was set when the block came right after a check, and 5.1 seconds after when it came 10 seconds after a check. With the interval set to 0 it took effect on the next request. The API runs with the default, so a blocked session is served for up to 15 seconds; setting `blockCheckIntervalMs: 0` in `apps/api/src/index.ts` would remove that at the cost of one more query per request (Q6, Q7). The personal access token path has no such cache.

### Consequences

- Good, sign-out ends the session on the next request (Q3).
- Good, a block is seen within the interval, 15.1 seconds at most with the default and on the next request with 0 (Q1, Q2).
- Good, the token is random and only its hash is stored, so a copy of the table holds no usable token.
- Bad, every request reads the database: 1.00 query per request with the default interval and 2.00 with 0, against none for a signed token (Q6, Q7, Q8).
- Bad, with the default interval a blocked account's session is still accepted for up to 15 seconds, which the project text did not say (Q1).
- Bad, the session store is state that has to be backed up and cleaned of expired rows.

### Measured rows for the choice

- Q3 session: after sign-out the next request is refused, `seconds accepted after sign-out: 0.0`, against Q5 for a signed token, `10.1`.
- Q2 session with the interval set to 0: `seconds accepted after block: 0.0`, against Q4 for a signed token, `10.0`.
- Q1 session with the default interval: the block takes effect after 15.1 seconds at most, 5.1 seconds when the block comes 10 seconds after a check, which is bounded and not open until expiry.

### Measured rows against the choice

- Q1 session with the default interval: a blocked account's session is accepted for `15.1` seconds when the block comes right after a check.
- Q6 session with the interval set to 0: `2.00` database queries per request; Q7 with the default interval: `1.00`; Q8 for a signed token: `0.00`.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-061; the cost of the database read on every request under load, measured here against an in-memory stand-in for the database
- D2: exposed (no); ticket: DT-043; a hosted identity provider: not run, and it would move accounts, blocks and roles to a service outside this repository
- D3: exposed (yes); ticket: DT-043; several API processes: each process keeps its own copy of the block-check cache, so the bound holds per process
- D4: exposed (yes); ticket: DT-043; a signed token with a deny list read on every request, which would give back the database read

## Pros and cons of the options

### Server-side sessions with hashed tokens

- Good, sign-out and a block are acted on by the server (Q2, Q3), and the token in the table is a hash.
- Bad, a database read on every request (Q6, Q7), and with the default interval a block waits for the next check (Q1).

### A short-lived signed token

- Good, no database read to accept a request (Q8).
- Bad, a block and a sign-out are not seen until the token expires (Q4, Q5), and a shorter lifetime means more renewals.
- Rejected because: a block has to stop the account at once or within a stated bound, and with this option the bound is the token lifetime; a deny list read on every request would bring back the database read (D4).

### A hosted identity provider

- Good, accounts, passwords and recovery are someone else's service (D2).
- Bad, a service outside the compose stack, and a block is a call to that service.
- Rejected because: it adds a service and an outside dependency to a first version that runs from one compose file, and it was not run.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 How long is a session accepted after a block, with the interval the API runs (15000), the block set right after a check and 10 seconds after one | session | `seconds accepted after block: 15.1` and `seconds accepted after block: 5.1` | sessions/run-output.txt:A1 default interval |
| Q2 How long is a session accepted after a block with the interval set to 0 | session | `seconds accepted after block: 0.0` | sessions/run-output.txt:A2 blockCheckIntervalMs |
| Q3 How long is a session accepted after sign-out | session | `seconds accepted after sign-out: 0.0` | sessions/run-output.txt:A3 sign-out |
| Q4 How long is a signed token with a lifetime of 10 seconds accepted after a block | signed token | `seconds accepted after block: 10.0` | sessions/run-output.txt:B1 block |
| Q5 How long is it accepted after sign-out | signed token | `seconds accepted after sign-out: 10.1` | sessions/run-output.txt:B2 sign-out |
| Q6 Database queries per request, interval 0 | session | `2.00` queries per request | sessions/run-output.txt:C1 session |
| Q7 Database queries per request, default interval | session | `1.00` query per request | sessions/run-output.txt:C2 session |
| Q8 Database queries per request for a signed token | signed token | `0.00` queries per request | sessions/run-output.txt:C3 signed |

## Not tested

- A hosted identity provider was not run.
- A real PostgreSQL: the database is an in-memory stand-in that answers the account store's six SQL strings, so the logic of `packages/auth` is the repository's and the statements were not executed by a database. The milliseconds per request are a floor and are not quoted as a cost.
- The roles and column grants of the accounts migration: the block is set directly on the stand-in.
- Several API processes.
- Password hashing time at sign-in.
- The signed token is a model written in the probe; the repository has no such code.

## Known differences not measured

- D1: the cost of the database read on every request under load.
- D2: a hosted identity provider: accounts, blocks and roles held outside this repository.
- D3: several API processes, each with its own block-check cache.
- D4: a signed token with a deny list read on every request.

## Reproduce

Run `tools/probes/sessions/run.sh`. The committed output of the quoted run is under `tools/probes/sessions/output/`. It needs Node and npm; no Docker and no database.

Timings come from a shared loaded machine (the load average is printed at the top of the output); a rerun is accepted within 1 second of a quoted time. Query counts are compared exactly.

## Links

- Record 0007, progress delivery
- `DECISIONS.md`, section "Accounts, sessions and the administrator role"
