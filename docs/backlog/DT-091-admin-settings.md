---
id: DT-091
title: Change plans and their limits in the administrator application (deferred)
status: proposed
priority: P3
size: S
risk: high
epic: EP-07
depends_on: [DT-077, DT-078, DT-083]
owns: [apps/admin/src/settings/**, apps/api/src/admin-settings/**, packages/ui/src/screens/admin/settings/**, docs/decisions/DT-091.md, docs/prompts/DT-091.md]
must_not_touch: [apps/web/**]
---
## Goal

Deferred: not scheduled before submission. An administrator changes the limits of a plan, and the plan of an account, on a screen.

## Context

The administrator application shows one screen in this version (DT-077), and its menu entry Settings does not navigate. This ticket is the section behind that entry. It waits for the market investigation (DT-083).

Limits are values of a plan (DT-078), read by every check through one function, so a change here takes effect at the next job with no restart and leaves every job already accepted under the limits it was accepted with (DT-078 A3). The server ceilings stay configuration and are not edited here.

## Acceptance

A1. When an administrator changes a limit of a plan, the system shall store the value with an audit event naming the actor, the plan, the limit, the old and the new value and the time, and the next upload of an account on that plan shall be checked against the new value. → test: apps/api/src/admin-settings/limits.int.spec.ts::a changed limit is one audit event and applies to the next upload

A2. If a new value is above the server ceiling for that limit, is zero or is negative, then the system shall refuse it and name the ceiling, and the plan shall be unchanged. → test: apps/api/src/admin-settings/invalid.int.spec.ts::a page limit above the page ceiling is refused with the ceiling named

A3. When an administrator puts an account on another plan, the system shall store it with an audit event, and the account's Settings screen shall show the new plan's limits. → test: apps/api/src/admin-settings/account-plan.int.spec.ts::an account moved to another plan reads the new limits from the settings route

## Test plan

Mutation for A2: compare with the ceiling in the screen only; the route accepts the value and the test goes red.

## Must not

Edit a server ceiling from a screen. Change a limit without an audit event. Build any of this before the ticket is scheduled.

## Out of scope

Payment (DT-085, DT-086). The plan model (DT-078).

## Open questions

- Whether other settings belong here. Default: only plans and their limits until the market investigation names more.
