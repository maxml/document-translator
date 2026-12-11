---
id: DT-053
title: Block an account on a confirmed malicious upload and let an administrator lift it
status: proposed
priority: P1
size: M
risk: high
epic: EP-06
depends_on: [DT-049, DT-052, DT-067]
owns: [apps/api/src/admin/**, packages/auth/src/block/**, packages/shared-types/src/errors/block.ts, packages/shared-types/src/errors/block.messages.json, packages/db/prisma/schema/blocks.prisma, packages/db/prisma/migrations/*_blocks/**, tools/e2e/block/**, docs/decisions/DT-053.md, docs/prompts/DT-053.md]
must_not_touch: [packages/quarantine/**]
---
## Goal

An account that uploads a file confirmed as malicious is blocked exactly once, on both doors, and an administrator can see why and lift the block with a recorded reason by steps that are written down.

## Context

DECISIONS.md, "Accounts in the first version": on a confirmed malicious file the file is deleted and the account is blocked, and the MCP door is authorized with the same accounts. A broken file is a different case from a malicious one and carries no penalty.

The quarantine (DT-050) deletes the bytes, writes the `rejected` state and, in that transaction, calls an account action port. This ticket implements the port in `packages/auth/src/block/` and adds the administrator routes. A verdict is malicious when the scanner reports a signature match (DT-052). The guard that refuses a blocked account already exists (DT-043 for sessions, DT-049 for tokens); this ticket proves the block reaches both.

A kill in the middle of a rejection is handled before the port is reached: DT-050 stores the verdict before the delete, and the next delivery of the inspection item completes the rejection and calls the port once (DT-067 A2). This ticket relies on that and keeps the port itself atomic and safe to call again.

The standard antivirus test file is a signature match. Under the rule as written it blocks the account that uploads it. A person who tries the service with that file therefore needs a short, exact way back, and the README carries it.

The audit rows of rejected uploads are a durable record written by DT-050. The administrator view here reads them through the reader of DT-067.

## Acceptance

A1. When the port is called for a rejected upload with a malicious verdict, the system shall set `blocked_at` on the account and append one block event in the caller's transaction, so that a rolled back transaction leaves neither and a second call for the same upload changes nothing. → test: packages/auth/src/block/apply.int.spec.ts::the block commits or rolls back with the rejection and a repeated call adds nothing

A2. If two malicious uploads of one account are rejected at the same moment, then the system shall record one block and one block event for the account. → test: packages/auth/src/block/apply.int.spec.ts::two concurrent malicious verdicts produce one block

A3. While an account is blocked, the system shall refuse its next request on the REST door and on the MCP door with `account_blocked`, for a live session and for a valid personal access token. → test: apps/api/src/admin/block-doors.int.spec.ts::a blocked account is refused on both doors with a live session and a valid token

A4. If an upload is rejected with a stored verdict that is not malicious, then the system shall leave `blocked_at` unset, for every such reject code in the catalogue, and if a file draws both a malicious verdict and another reject code, then the stored verdict is the malicious one (DT-050 A4) and the account shall be blocked. → test: packages/auth/src/block/no-block.int.spec.ts::no reject code without a malicious verdict blocks, and an archive holding the test string blocks although its type is unsupported

A5. When the standard antivirus test file is uploaded, the system shall end with the upload `rejected`, the bytes deleted, the reply `test_file_detected` and the uploading account blocked, and a second account shall be unaffected. → test: apps/api/src/admin/test-file.int.spec.ts::the test file blocks the uploading account and no other

A6. Where the caller holds a session of the audience `admin` (DT-043 A8) and `requireAdministrator` (DT-043 A4) passes it, the system shall list blocked accounts and rejected uploads with verdict, rule, sha-256, size, sanitized name and timestamps read through the quarantine audit reader, and shall answer every other caller as DT-043 does: 401 to a caller with no session of the audience `admin`, a `user` session of an administrator included, and `admin_role_required` to an `admin` session whose account no longer has the role. → test: apps/api/src/admin/admin-view.int.spec.ts::an administrator sees the audit row of a rejected upload, a user session gets 401, and an admin session whose role was changed to user gets admin_role_required

A7. When an administrator lifts a block, the system shall require a reason, clear the block, and append an audit event with actor, account, reason and time, the list of events shall show it after a restart, and the steps the README gives for a lift (the administrator variables and the route) shall restore a blocked account when run as written. → command: `tools/e2e/block/lift.sh` exits 0 after blocking an account with the test file, running the README's lift steps extracted from the README, and translating a file with that account, and the test `apps/api/src/admin/lift.int.spec.ts` (a lift without a reason is refused and a lift with one is an audit event) passes

A8. The system shall tell a blocked user that the account is suspended pending review, without the signature name or the rule that fired. → test: apps/api/src/admin/block-message.spec.ts::the block message carries no signature and no rule

## Test plan

Integration tests run against a real PostgreSQL with the quarantine's reject path driven by a scripted inspector verdict, so no scanner container is needed. A3 signs in, creates a token, applies the block through the port and then calls one REST route and one MCP tool. A5 runs with the real scanner container and the test string written from its published 68 characters.

A4 walks the error catalogue: the test fails when a new reject code is added without a row in its table saying whether it carries a malicious verdict.

Asserted case inside A6: the row shown equals the row written by the quarantine for an upload rejected before the API restarted.

The lift steps are written in the README by DT-070, which depends on this ticket; `tools/e2e/block/lift.sh` takes them from the README's tagged block, so a README that drifts from the route turns the script red. Until DT-070 lands the script reads the same block from `tools/e2e/block/lift-steps.md`, which DT-070 copies from.

Mutation for A1: apply the block in a separate transaction after the state write; the rollback case goes red with a block and no rejection.

Mutation for A2: replace the conditional update with read then write; the concurrency test goes red with two events.

Mutation for A3: skip the block check for token principals; the MCP half goes red.

Mutation for A4: block on `active_content`; the table test goes red.

Mutation for A4, second guard: decide the block from the reply code of the first inspector that rejected; the archive case goes red with an unblocked account.

Mutation for A5: treat the test signature as a plain rejection; the test file test goes red on the account state.

Mutation for A7: allow an empty reason; the lift test goes red.

## Must not

Delete an account or its data when blocking. Block on a scanner failure, a broken file, an oversized file, an unsupported type or a scanned PDF. Let a user lift their own block. Show the signature, the rule or another account's data to a non-administrator. Lift a block without an audit event.

## Out of scope

Deciding whether a verdict is malicious (DT-052). Deleting the bytes and writing the audit row (DT-050). Completing a rejection that a kill interrupted (DT-067). A screen for these routes: the administrator application (DT-077) shows one screen in this version, the overview, whose accounts summary counts blocked accounts through the reader of DT-043 and reads none of these routes; the list, the audit rows and the lift stay API routes with the commands in the README until the Accounts section is built (DT-087, not scheduled). Automatic expiry of blocks.

## Open questions

- A softer rule for the block. Default: the rule as written in the acceptance items, where any signature match, the test file included, blocks the whole account. The softer variant would reject the test file without blocking and would limit a block to new uploads through a separate column `uploads_blocked_at`, so earlier results stay readable; choosing it changes A3, A5 and the expected state in DT-062.
- Whether a blocked account can still read and download its earlier results. Default: no, the account is blocked as a whole; the softer rule above would change it.
- Where block events and lift events are stored. Default: an append-only table in this ticket's own schema file and migration folder (`blocks`), written and read only through `packages/auth/src/block/`.
