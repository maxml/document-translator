---
id: DT-092
title: Approve additions to the system glossary in the administrator application (deferred)
status: proposed
priority: P3
size: S
risk: high
epic: EP-07
depends_on: [DT-077, DT-083, DT-084, DT-090]
owns: [apps/admin/src/glossary-approvals/**, apps/api/src/admin-glossary-approvals/**, packages/ui/src/screens/admin/glossary-approvals/**, docs/decisions/DT-092.md, docs/prompts/DT-092.md]
must_not_touch: [apps/web/**]
---
## Goal

Deferred: not scheduled before submission. A term that a user adds to the system glossary takes effect only after an administrator approves it in the administrator application.

## Context

Users improve a glossary by adding terms it does not hold (DT-084). For the system glossary, which every other account uses by default, an addition waits as pending until an administrator approves it. Nobody builds this now.

## Acceptance

A1. When an administrator opens the approvals list, the system shall show every pending addition to the system glossary with the term, the proposing account and the time, read from the pending additions of DT-084 A5. → test: apps/api/src/admin-glossary-approvals/list.int.spec.ts::pending additions are listed with term, account and time after a restart

A2. When an administrator approves a pending addition, the system shall add the term to the system glossary as a new version and append an audit event with the actor, in one transaction, and jobs submitted afterwards with the system glossary shall use it; if the system glossary already holds the term by then, then the system shall refuse the approval and leave the addition pending with that reason. → test: apps/api/src/admin-glossary-approvals/approve.int.spec.ts::an approval is one new version with an audit event, and a term the glossary already holds is not approved over it

A3. When an administrator rejects a pending addition, the system shall record the rejection with a reason, tell the proposing user, and leave the system glossary unchanged. → test: apps/api/src/admin-glossary-approvals/reject.int.spec.ts::a rejection keeps the version unchanged and the proposer reads the reason

## Test plan

Mutation for A2: apply the addition when it is proposed; the list is empty before any approval and the test goes red. Second mutation: approve two pending additions of one term at the same moment without a lock; the test goes red on two versions.

## Must not

Let an addition reach the system glossary without an approval. Let a user approve. Build any of this before the ticket is scheduled.

## Out of scope

Proposing a term (DT-084). Direct editing by an administrator (DT-090).

## Open questions

- Whether approved terms are credited to the proposer. Default: no.
