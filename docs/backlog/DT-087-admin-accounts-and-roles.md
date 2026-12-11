---
id: DT-087
title: Manage accounts and roles in the administrator application (deferred)
status: proposed
priority: P3
size: S
risk: high
epic: EP-07
depends_on: [DT-053, DT-077, DT-083]
owns: [apps/admin/src/accounts/**, apps/api/src/admin-accounts/**, packages/ui/src/screens/admin/accounts/**, docs/decisions/DT-087.md, docs/prompts/DT-087.md]
must_not_touch: [apps/web/**]
---
## Goal

Deferred: not scheduled before submission. An administrator sees the accounts, changes a role, and lifts a block from a screen, where today those are an environment variable and API routes.

## Context

The administrator application shows one screen in this version (DT-077), and its menu entry Accounts does not navigate. This ticket is the section behind that entry. It waits for the market investigation (DT-083), which decides what the administrator application counts and shows.

The rules exist already: the role is decided by `requireAdministrator` (DT-043 A4), and blocking and lifting with their audit events are DT-053. This ticket adds a role change with an audit event and puts the existing routes behind screens.

## Acceptance

A1. When an administrator opens Accounts, the system shall list the accounts in pages with e-mail, role, state and plan, and the blocked accounts with the time, the reason and the verdict that caused the block, read through the readers of DT-043 and DT-053. → test: apps/api/src/admin-accounts/list.int.spec.ts::accounts are listed in pages with role, state and plan, and a blocked account shows its verdict

A2. When an administrator changes an account's role, the system shall require a reason, store the role and append an audit event with actor, account, old role, new role, reason and time in one transaction; if the change would leave no administrator, then the system shall refuse it. → test: apps/api/src/admin-accounts/role.int.spec.ts::a role change is one audit event with its reason, and demoting the last administrator is refused

A3. When an administrator lifts a block from the screen, the system shall call the lift of DT-053 A7 with the reason entered, and the screen shall show the audit events of the account afterwards. → test: apps/admin/src/accounts/lift.e2e.spec.ts::a lift from the screen needs a reason and appears in the account's audit list

## Test plan

Mutation for A2: write the role and the audit event in two transactions; a rollback of the second leaves a changed role with no event and the test goes red. Second mutation: skip the last-administrator check; the refusal case goes red.

## Must not

Decide the role anywhere but `requireAdministrator`. Change a role or lift a block without an audit event. Build any of this before the ticket is scheduled.

## Out of scope

The block itself (DT-053). Deleting accounts. Signing in as another account.

## Open questions

- Whether an administrator can change their own role. Default: no.
