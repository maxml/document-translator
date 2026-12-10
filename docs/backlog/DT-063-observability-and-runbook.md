---
id: DT-063
title: Make the service answerable at 3am
status: proposed
priority: P1
size: M
risk: low
epic: EP-07
depends_on: [DT-022, DT-028, DT-037, DT-040, DT-043, DT-057, DT-059]
owns: [packages/logger/**, packages/telemetry/**, apps/api/src/health/**, apps/api/src/ops/**, apps/worker/src/health/**, docs/runbook/**, docs/decisions/DT-063.md, docs/prompts/DT-063.md]
must_not_touch: [apps/api/src/jobs/**]
---
## Goal

The person on call can follow one job from the HTTP request to the last provider call, see what is stuck and why, and find the action to take in a runbook whose queries are known to run.

## Context

The brief: "Observability: your service breaks in production at 3am and you are on call. What do you look at, and is it in the repo?"

The observability stack and the delivery pipeline exist outside this repository and are connected when the service goes to production. They are described without names in DECISIONS.md. This repository exposes what they need: structured logs with a trace id, health endpoints with named checks, a metrics endpoint, and a runbook (ADR 0015). No monitoring stack is added to the compose file.

Runs after, when it ships: DT-052. Readiness checks are discovered from the services that exist, so the scanner check and the runbook page "scanner down" are present when the scanner service is part of the stack and absent, with no failing test, when DT-052 is cut.

Three durable records written by earlier tickets get their operational reader here: dead units with their reasons (DT-057), ledger calls in the state `outcome_unknown` (DT-018, policy in DT-068), and rows of the `runs` table left in the running state (DT-059), which are child processes in the PDF engine or the parser sandbox that nobody is waiting for. A call in the unknown state may have been paid for with no result stored, so it is the first thing the on-call view lists.

The worker health endpoint and the API checks are registered through the start-up hook files of this ticket's own directories (`apps/worker/src/health/startup.ts`, `apps/api/src/health/startup.ts`), which the generated barrels discover. No main file is edited.

## Acceptance

A1. When a job is created, the system shall carry one trace id from the HTTP request through the queue to every engine call and provider call of that job, and every log line of the API and the worker for that job shall be one JSON object containing it. → test: apps/api/src/health/trace.int.spec.ts::one trace id links the request, the queue handler and the outgoing calls

A2. The system shall answer a liveness endpoint that depends on the process only, and a readiness endpoint with named checks for database, queue, translation engine, PDF engine, provider key and, when the scanner service is part of the stack, the scanner, where a failed dependency is reported by its name and a missing provider key is reported as degraded. → test: apps/api/src/health/readiness.int.spec.ts::each failed dependency is named and a missing provider key is degraded

A3. The system shall expose a metrics endpoint with queue depth, job durations by terminal state, unit failures and unit deliveries, ledger cost by stage, the count of calls in `outcome_unknown`, the count of runs left running and the bytes read from upload requests, and each value shall equal what a query on a seeded database returns. → test: apps/api/src/ops/metrics.int.spec.ts::metric values equal the seeded rows

A4. Where the caller has the role `admin`, the system shall list jobs that have made no progress for longer than the configured threshold, dead units with their reasons, ledger calls in `outcome_unknown` with job, stage and age, and runs left in the state `requested` or `running` with service, state, recorded attempt, pid, start time and age, and shall answer 404 to any other role. → test: apps/api/src/ops/on-call-view.int.spec.ts::the on-call view lists a stuck job, a dead unit, an outcome-unknown call, a run left requested and a run left running

A5. The system shall keep one runbook page per alert with the symptom, the query to run and the action to take, and every query in the runbook shall execute against a seeded database and return the rows the page describes. → test: apps/api/src/ops/runbook.int.spec.ts::every runbook query runs and returns the described rows

A6. The system shall write no document text, no translated text, no personal access token, no session token and no provider key to any log, at any level. → test: packages/logger/src/redaction.int.spec.ts::a full job leaves no document text and no secret in the captured logs

A7. When the worker process is running, the system shall answer a worker health endpoint that reports the last successful queue fetch and turns unhealthy when that is older than the configured interval. → test: apps/worker/src/health/worker-health.int.spec.ts::a worker that stopped fetching turns unhealthy

## Test plan

Integration tests run the API and the worker in process against a real PostgreSQL, with the engine and the provider faked. Logs are captured from both processes into memory. A6 runs a whole job on a document with a known marker string and a known token, then searches the captured logs for both.

A4 seeds one job with an old last event, one unit moved to the dead state with a reason (one by the failure maximum and one by the delivery cap), one `reserved` ledger row older than the listing window with no `settled` row, one `runs` row in the state `requested` with no pid, and one `runs` row in the running state. It reads them through the DT-018 reader, the queue's status reader and the runs reader of DT-059; this view is the reader of those records for the person on call.

A5 extracts the fenced queries from the files under `docs/runbook/` and runs each one, so a schema change that breaks a runbook page fails the suite.

The statement for DECISIONS.md about what lives outside the repository is written by DT-071.

Mutation for A1: drop the trace id when the job is enqueued; the trace test goes red at the queue handler.

Mutation for A4: remove the age condition from the `outcome_unknown` listing or the listing itself; the on-call view test goes red.

Mutation for A4, runs: leave the runs listing out of the view; the on-call view test goes red on the seeded run.

Mutation for A6: log the unit text at debug level; the redaction test goes red.

## Out of scope

A metrics store, dashboards, alert routing and log shipping: they belong to the stack outside this repository. Tracing export to an outside collector. An on-call screen in the web app: the view is an API route, and the screen inventory marks it as having no screen. Deciding the policy for `outcome_unknown` calls (DT-068). Reaping runs left running (DT-059).

## Open questions

- Which alerts get a runbook page. Default: job stuck, unit dead, `outcome_unknown` present, run left running, queue depth growing, engine down, scanner down, provider key missing or quota reached, storage nearly full.
- Format of the metrics endpoint. Default: the plain text exposition format that common collectors scrape, protected by the internal network or an operator token.
- The stuck threshold. Default: no job event for 10 minutes while the job is `running`.
