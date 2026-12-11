---
id: DT-090
title: Edit the system glossary in the administrator application (deferred)
status: proposed
priority: P3
size: S
risk: high
epic: EP-07
depends_on: [DT-077, DT-083, DT-096]
owns: [apps/admin/src/glossary/**, apps/api/src/admin-glossary/**, packages/ui/src/screens/admin/glossary/**, docs/decisions/DT-090.md, docs/prompts/DT-090.md]
must_not_touch: [apps/web/**]
---
## Goal

Deferred: not scheduled before submission. An administrator edits the system glossary on a screen, where today it changes only by a commit to its seed file.

## Context

The administrator application shows one screen in this version (DT-077), and its menu entry System glossary does not navigate. This ticket is the section behind that entry. It waits for the market investigation (DT-083).

The system glossary is the default of every translation (DT-096), so a change to it changes what every user gets who did not choose their own. Versions are never edited: a change stores a new version, and jobs in flight keep the version they started with (DT-096 A3). A term has a key and a value as DT-096 defines them, so adding, changing and removing a term are three distinct operations.

## Acceptance

A1. When an administrator adds, changes or removes a term of the system glossary, the system shall store a new version with an audit event naming the actor, the term, the old and the new value and the time, and jobs submitted afterwards with the system glossary shall use the new version while a job in flight keeps its own. → test: apps/api/src/admin-glossary/edit.int.spec.ts::an edit is a new version with an audit event, the next job uses it and a running job does not

A2. When the migration step runs after an administrator has edited the system glossary, the system shall keep the administrator's version and shall not replace it with the seed file. → test: apps/api/src/admin-glossary/seed.int.spec.ts::a restart with the migration step leaves the edited version in force

A3. If the caller does not hold a session of the audience `admin` (DT-043 A8), then the system shall refuse the edit and leave the system glossary unchanged. → test: apps/api/src/admin-glossary/guard.int.spec.ts::a user session, a token and an administrator's translator session each leave the version unchanged

## Test plan

Mutation for A2: reload the seed file on every start; the edited version is replaced and the test goes red.

Mutation for A3: accept the session of the translator for an account with the administrator role; the guard test goes red.

## Must not

Edit a stored version in place. Change the system glossary from the translator. Build any of this before the ticket is scheduled.

## Out of scope

Approving terms that users propose (DT-092). A user's own additions and copies (DT-084).

## Open questions

- What the seed file is once administrators edit on a screen. Default: the starting content for an empty database only.
