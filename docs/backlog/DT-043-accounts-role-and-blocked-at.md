---
id: DT-043
title: Carry accounts over with role and blocked-at
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-020]
owns: [packages/auth/**, apps/api/src/auth/**, packages/db/src/schema/accounts.*, packages/db/migrations/accounts/**, packages/shared-types/src/errors/auth.ts, packages/shared-types/src/errors/auth.messages.json, docs/decisions/DT-043.md, docs/prompts/DT-043.md]
must_not_touch: [apps/api/src/jobs/**]
---
## Goal

Every request on either door is made by a known account, every job belongs to one account, and an account can be blocked with effect on its next request.

## Context

DECISIONS.md, "Accounts in the first version": accounts exist and come from the starter the repository was generated from. The MCP door is authorized too. An account that uploads a confirmed malicious file is blocked.

The brief does not ask for sign-in. It is here because deleting a confirmed malicious upload and blocking its sender needs an identity, and because two users must never see each other's documents.

ADR 0009 chooses server-side sessions with hashed tokens. The starter's account code has passwords and opaque sessions. It has no role and no block, so this ticket adds `role` (`user` or `admin`) and `blocked_at` to the account. The migration directory `accounts` declares that it comes after the core tables (DT-020), because it adds the foreign key from `jobs.account_id`.

One guard function resolves the principal for every door. The REST routes use it with a session cookie, and the MCP door uses the same function with a personal access token (DT-049). The block is checked in that function, so no door can forget it.

The module is registered through the generated barrel as `apps/api/src/auth/auth.module.ts`.

## Acceptance

A1. When a person registers and signs in, the system shall store the password only as a hash from a memory-hard function and the session token only as a hash, and shall set the cookie with HttpOnly and SameSite, and with Secure when the host is other than localhost. → test: apps/api/src/auth/session.int.spec.ts::no plaintext password or session token is stored and the cookie flags are set

A2. The system shall resolve the principal of every request through one guard function, and a route registered without it shall fail a test that walks the route table. → test: apps/api/src/auth/guard-coverage.spec.ts::every route except the public list resolves its principal through the guard

A3. If an account has `blocked_at` set, then the system shall refuse its next request at the guard with `account_blocked`, including a request made with a session that was valid before the block, within the configured check interval. → test: apps/api/src/auth/blocked.int.spec.ts::a live session is refused after the account is blocked

A4. The system shall store `role` and `blocked_at` on the account, and a reader shall return for an account whether it is blocked, since when, and its role, after a process restart. → test: packages/auth/src/account-state.int.spec.ts::the block state and role read back after a restart

A5. If an account asks for a job, upload or output that belongs to another account, then the system shall answer 404, and every query for those records shall take the account id as a required parameter. → test: packages/auth/src/ownership.int.spec.ts::another account's job is not found through any query

A6. When the stack starts with the administrator variables set, the system shall create one account with role `admin` if none exists, and the repository shall contain no default password. → test: apps/api/src/auth/first-admin.int.spec.ts::the first admin is created once from the environment

A7. If sign-in attempts for one account or from one address pass the configured rate, then the system shall answer 429 with `Retry-After` and make no password comparison. → test: apps/api/src/auth/rate-limit.int.spec.ts::attempts over the limit get 429 before the password is checked

## Test plan

Integration tests run against a real PostgreSQL started by Vitest (run in `tools/probes/test-runner/`, ADR 0014). Time is injected, so the check interval of A3 is tested without waiting.

A4 is the reader test for the account columns this ticket adds. The administrator routes (DT-053) and the guard read through that reader.

A5 is written against the query layer of this package. DT-040 repeats it through each REST route and DT-042 through each MCP tool.

A6 also asserts that a second start changes nothing, and that a start with the variables absent creates no administrator and logs one line saying so.

Mutation for A2: register one route without the guard; the route table test goes red.

Mutation for A3: read the block state from the session cache without the interval check; the live session test goes red.

Mutation for A5: make the account id parameter optional in one query; the ownership test goes red.

Mutation for A7: move the rate check after the password comparison; the rate limit test goes red on the comparison count.

## Must not

Store a password, a session token or any credential in plaintext, or write one to a log. Check the block anywhere except the guard function. Ship a default administrator password, in code or in `.env.example`. Let a query for a job, upload or output run without an account id.

## Out of scope

Personal access tokens (DT-049). Applying a block when a malicious upload is confirmed, and the administrator routes that lift it (DT-053). Sign-in screens (DT-041). Password reset by email.

## Open questions

- Whether registration is open. Default: open registration in the compose stack, stated in the README, with a setting that closes it.
- Session lifetime and the block check interval. Default: 7 days and 15 seconds, both configuration.
- A block limited to uploads, with reading of earlier results left open. Default: no such state; a blocked account is refused on every request, as A3 says. If the softer rule described in DT-053 is taken, a column `uploads_blocked_at` is added by a migration in that ticket and enforced by the intake function.
