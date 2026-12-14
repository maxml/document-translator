---
id: DT-100
title: Keep password hashes out of every response and refuse to link Google sign-in to an unproven password account
status: in_progress
priority: P0
size: M
risk: high
epic: EP-09
depends_on: [DT-001, DT-043]
owns: [apps/api/src/db/index.ts, apps/api/src/db/db.integration.test.ts, apps/api/src/users/**, docs/decisions/DT-100.md, docs/prompts/DT-100.md]
must_not_touch: [apps/api/src/auth/**, packages/db/**]
---
## Goal

No response of the API carries a password hash, and a Google sign-in never takes over an account that someone else created with a password for the same email.

## Context

Found in the review of pull request #6 (DT-001).

`listUsers` in `apps/api/src/db/index.ts` calls `findMany` with no `select`, so every `User` row leaves the database with its `passwordHash` column. The shared `User` type drops the field at compile time only; nothing strips it from the response. `GET /api/users` is behind `SessionGuard`, which checks for a session and no role, and registration is open. Anyone can register and then read up to 100 emails with their scrypt hashes.

The Google sign-in path upserts a `User` by email and links the Google account to it. Registration never proves that the email belongs to the person who registered. An attacker registers `victim@example.com` with a password of their own; when the victim later signs in with Google, the account is linked to the attacker's row, and the attacker's password and sessions keep working on it. The guard in `createPasswordUser` covers only the opposite order. The user write and the account write are two separate statements.

## Acceptance

A1. `GET /api/users` and every other route that returns a user returns no key named `passwordHash`, for a user with a password and for one without. → test: `apps/api/src/users/users.controller.spec.ts::no response carries a password hash`
A2. Every query in `apps/api/src/db/index.ts` whose result reaches a response names its columns, and none of them names `passwordHash`. → test: `apps/api/src/db/db.integration.test.ts::user queries select no password hash`
A3. When a Google sign-in arrives for an email that belongs to a user with a password and no linked Google account, the system does not link the account and does not sign the caller in to that user; the response says the email is already registered with a password. → test: `apps/api/src/db/db.integration.test.ts::google sign-in does not take over a password account`
A4. The user write and the account write of a Google sign-in commit or roll back together. → test: `apps/api/src/db/db.integration.test.ts::google link is one transaction`

## Test plan

A1 is checked through the HTTP layer, not by reading the type, because the type was what hid the leak. For A3 the test first registers the email with a password, then signs in with Google for the same email, and asserts that the stored password hash and the open sessions of the first user are unchanged and that no `authAccount` row exists. Mutation: remove the `select` from `listUsers` and A1 fails; remove the refusal and A3 fails.

## Must not

- Must not return or log a password hash anywhere, including error details.
- Must not merge two accounts silently in either order.

## Out of scope

Email verification at registration. It would close the same gap from the other side and is a larger change than the submission needs.
