---
id: DT-043
title: Carry accounts over with role and blocked-at
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-020]
owns: [packages/auth/**, apps/api/src/auth/**, packages/db/prisma/schema/accounts.prisma, packages/db/prisma/migrations/*_accounts/**, packages/shared-types/src/errors/auth.ts, packages/shared-types/src/errors/auth.messages.json, docs/decisions/DT-043.md, docs/prompts/DT-043.md]
must_not_touch: [apps/api/src/jobs/**]
---
## Goal

Every request on either door is made by a known account, every job belongs to one account, and an account can be blocked with effect on its next request.

## Context

DECISIONS.md, "Accounts in the first version": accounts exist, and the workspace this project began from already ships account code. The MCP door is authorized too. An account that uploads a confirmed malicious file is blocked.

The brief does not ask for sign-in. It is here because deleting a confirmed malicious upload and blocking its sender needs an identity, and because two users must never see each other's documents.

ADR 0009 chooses server-side sessions with hashed tokens. The account code this ticket starts from, in `packages/auth` as DT-001 leaves it, has passwords and opaque sessions. It has no role and no block, so this ticket adds `role` (`user` or `admin`) and `blocked_at` to the account. The migration folder of `accounts` is dated after the core one (DT-020), because it adds the foreign key from `jobs.account_id`.

Roles are real in this version. There are two, user and administrator, and the role decides two things: the administrator routes of the API answer an administrator only, and the administrator application, which is its own service with its own sign-in (DT-077), admits an administrator only. Both ask one function of this package, `requireAdministrator(principal)`, so the rule exists once. Changing an account's role through a screen is a later ticket (DT-087, not scheduled); in this version the first administrator comes from the environment (A6).

A session belongs to one application. The user application and the administrator application run on one host on two ports, and a browser sends a cookie to every port of a host, so one shared session would let either application act with the other's sign-in and would let one overwrite the other's cookie. Every session row therefore carries an audience, `user` or `admin`, set by the route that created it and never changed, and each audience has its own cookie name. `POST /auth/session` creates a `user` session. `POST /admin/session`, also in this module, asks `requireAdministrator` and creates an `admin` session, or refuses with `admin_role_required` and creates nothing. The guard takes the audience a route declares: an administrator route accepts an `admin` session only, so the `user` session of an account that is an administrator is answered like no session at all, and a route of the user application accepts a `user` session only. Signing in or out on one application leaves the other's session as it was.

Cookies alone do not separate two ports, so the origin does. The API allows requests with credentials from two origins, both configuration: the user application's and the administrator application's. A request with a session cookie whose `Origin` header is present and is not the origin of that session's audience is refused before the guard resolves anything, on every method; a request with no `Origin` (a command-line client) is judged by its cookie alone.

One guard function resolves the principal for every door. The REST routes use it with a session cookie, and the MCP door uses the same function with a personal access token (DT-049). The block is checked in that function, so no door can forget it.

The module is registered through the generated barrel as `apps/api/src/auth/auth.module.ts`.

## Acceptance

A1. When a person registers and signs in, the system shall store the password only as a hash from a memory-hard function and the session token only as a hash, and shall set the cookie with HttpOnly and SameSite, and with Secure when the host is other than localhost. → test: apps/api/src/auth/session.int.spec.ts::no plaintext password or session token is stored and the cookie flags are set

A2. The system shall resolve the principal of every request through one guard function, and a route registered without it shall fail a test that walks the route table. → test: apps/api/src/auth/guard-coverage.spec.ts::every route except the public list resolves its principal through the guard

A3. If an account has `blocked_at` set, then the system shall refuse its next request at the guard with `account_blocked`, including a request made with a session that was valid before the block, within the configured check interval. → test: apps/api/src/auth/blocked.int.spec.ts::a live session is refused after the account is blocked

A4. The system shall store `role` and `blocked_at` on the account, and a reader shall return for an account whether it is blocked, since when, and its role, after a process restart; `requireAdministrator` shall pass a principal whose stored role is `admin` and refuse every other principal with `admin_role_required`, reading the role from the account row on each call and never from the session. → test: packages/auth/src/account-state.int.spec.ts::the block state and role read back after a restart, a user is refused with admin_role_required, and an administrator whose role was changed to user is refused on the next call with the session still valid

A5. If an account asks for a job, upload or output that belongs to another account, then the system shall answer 404, and every query for those records shall take the account id as a required parameter. → test: packages/auth/src/ownership.int.spec.ts::another account's job is not found through any query

A6. When the stack starts with the administrator variables set, the system shall create one account with role `admin` if none exists, and the repository shall contain no default password. → test: apps/api/src/auth/first-admin.int.spec.ts::the first admin is created once from the environment

A7. If sign-in attempts for one account or from one address pass the configured rate, then the system shall answer 429 with `Retry-After` and make no password comparison. → test: apps/api/src/auth/rate-limit.int.spec.ts::attempts over the limit get 429 before the password is checked

A8. The system shall give every session one audience, `user` or `admin`, with a cookie name per audience, create an `admin` session only through `POST /admin/session` after `requireAdministrator` has passed, and accept on a route only a session of the audience the route declares, so that an administrator's `user` session is answered 401 on an administrator route and an `admin` session is answered 401 on a route of the user application; signing in or out with one audience shall leave a session of the other valid; and a request that carries a session cookie and an `Origin` other than the configured origin of that audience shall be refused with 403 and no CORS allowance. → test: apps/api/src/auth/audience.int.spec.ts::an administrator's user session is refused on an administrator route, an admin session is refused on a user route, a user with the right password gets admin_role_required and no session row from the administrator sign-in, both cookies coexist and signing out of one keeps the other, and a request from the other application's origin is refused for each audience

## Test plan

Integration tests run on Jest (ADR 0014) against a real PostgreSQL. Time is injected, so the check interval of A3 is tested without waiting.

A4 is the reader test for the account columns this ticket adds. The administrator routes (DT-053) and the guard read through that reader.

A5 is written against the query layer of this package. DT-040 repeats it through each REST route and DT-042 through each MCP tool.

A6 also asserts that a second start changes nothing, and that a start with the variables absent creates no administrator and logs one line saying so.

Mutation for A2: register one route without the guard; the route table test goes red.

Mutation for A3: read the block state from the session cache without the interval check; the live session test goes red.

Mutation for A4: read the role from the session payload; the case of the administrator whose role was changed goes red.

Mutation for A5: make the account id parameter optional in one query; the ownership test goes red.

Mutation for A7: move the rate check after the password comparison; the rate limit test goes red on the comparison count.

A8 is the test at the choke point for the separation of the two applications: every session passes the guard, and the guard cannot be asked without an audience. The administrator routes of DT-053, DT-063 and DT-077 declare the audience `admin` and add no check of their own; their README commands sign in through `POST /admin/session` first.

Mutation for A8: let the guard accept any session whose account is an administrator on an administrator route; the first case goes red. Second mutation: use one cookie name for both audiences; the coexistence case goes red, because the second sign-in replaces the first cookie. Third mutation: drop the origin comparison; the cross-origin case goes red for both audiences.

## Must not

Store a password, a session token or any credential in plaintext, or write one to a log. Check the block anywhere except the guard function. Accept a session on a route of another audience. Share a cookie name between the two applications. Allow credentialed requests from any origin. Ship a default administrator password, in code or in `.env.example`. Let a query for a job, upload or output run without an account id.

## Out of scope

Personal access tokens (DT-049). Applying a block when a malicious upload is confirmed, and the administrator routes that lift it (DT-053). Sign-in screens (DT-041 for the user application, DT-077 for the administrator application). Password reset by email.

## Open questions

- Whether registration is open. Default: open registration in the compose stack, stated in the README, with a setting that closes it.
- Session lifetime and the block check interval. Default: 7 days and 15 seconds, both configuration.
- A block limited to uploads, with reading of earlier results left open. Default: no such state; a blocked account is refused on every request, as A3 says. If the softer rule described in DT-053 is taken, a column `uploads_blocked_at` is added by a migration in that ticket and enforced by the intake function.
