---
id: DT-088
title: Show jobs that need attention in the administrator application (deferred)
status: proposed
priority: P3
size: S
risk: low
epic: EP-07
depends_on: [DT-063, DT-067, DT-077, DT-083]
owns: [apps/admin/src/jobs/**, packages/ui/src/screens/admin/jobs/**, docs/decisions/DT-088.md, docs/prompts/DT-088.md]
must_not_touch: [apps/web/**, apps/api/src/ops/**]
---
## Goal

Deferred: not scheduled before submission. An administrator sees on a screen the jobs and uploads that need a person: stuck or failed jobs, dead units, runs left unfinished and uploads that were abandoned.

## Context

The administrator application shows one screen in this version (DT-077), and its menu entry Jobs does not navigate. This ticket is the section behind that entry. It waits for the market investigation (DT-083).

The data exists as an API route for the person on call (DT-063 A4) and as the upload audit reader (DT-067). This ticket puts a screen on them and adds no new record.

## Acceptance

A1. When an administrator opens Jobs, the system shall list jobs with no progress beyond the threshold, dead units with their reasons, calls in `outcome_unknown` and runs left `requested` or `running`, equal to what the on-call route of DT-063 A4 returns for the same database. → test: apps/admin/src/jobs/jobs.e2e.spec.ts::the screen shows the rows the on-call route returns for a seeded database

A2. When an administrator opens the uploads tab, the system shall list uploads that were abandoned or rejected with their state, verdict and time, read through the audit reader of DT-067, with no file name that was not sanitized. → test: apps/admin/src/jobs/uploads.e2e.spec.ts::abandoned and rejected uploads are listed from the audit reader with sanitized names

A3. If the caller is not an administrator, then the system shall show nothing of this section. → test: apps/admin/src/jobs/guard.e2e.spec.ts::a user session gets admin_role_required on every request of the section

## Test plan

Mutation for A3: fetch the rows before the role is checked; the guard test goes red on a response that carries rows.

## Out of scope

Acting on a job (retry, cancel on behalf of a user). The on-call route and the runbook (DT-063).

## Open questions

- Whether an administrator can cancel or requeue a job from here. Default: no, the screen only shows.
