---
id: DT-063
title: Make the service answerable at 3am
status: proposed
priority: P1
size: M
risk: low
epic: EP-07
depends_on: [DT-022, DT-028, DT-037, DT-040, DT-043, DT-057, DT-059, DT-095]
owns: [packages/logger/**, packages/telemetry/**, apps/api/src/health/**, apps/api/src/ops/**, apps/worker/src/health/**, tools/health/**, docs/runbook/**, docs/decisions/DT-063.md, docs/prompts/DT-063.md]
must_not_touch: [apps/api/src/jobs/**]
---
## Goal

The person on call can follow one job from the HTTP request to the last provider call, see what is stuck and why, and find the action to take in a runbook whose queries are known to run.

## Context

The brief: "Observability: your service breaks in production at 3am and you are on call. What do you look at, and is it in the repo?"

The observability stack and the delivery pipeline exist outside this repository and are connected when the service goes to production. They are described without names in DECISIONS.md. This repository exposes what they need: structured logs with a trace id, health endpoints with named checks, a metrics endpoint, and a runbook (ADR 0015). No monitoring stack is added to the compose file.

Runs after, when it ships: DT-052. Readiness checks are discovered from the services that exist, so the scanner check and the runbook page "scanner down" are present when the scanner service is part of the stack and absent, with no failing test, when DT-052 is cut.

Three durable records written by earlier tickets get their operational reader here: dead units with their reasons (DT-057), ledger calls in the state `outcome_unknown` (DT-018, policy in DT-068), and rows of the `runs` table left in the running state (DT-059), which are child processes in the PDF engine or the parser sandbox that nobody is waiting for. A call in the unknown state may have been paid for with no result stored, so it is the first thing the on-call view lists.

Every service of the compose stack has a health check, and each check has one owner: the ticket that owns the service's compose fragment. That ticket writes two things in its fragment, the compose `healthcheck` of the container and a label `health.probe` whose value is one of three forms: an HTTP address on the internal network that answers 200 when the service is healthy, `check:<name>` for a service a named readiness check probes, or `one-shot` for a service that runs once and exits. The grammar is defined and checked from the first wave by `tools/submodules/compose-check.mjs` (DT-001 A6), and every owner passes that check in an acceptance line of its own ticket, so no fragment arrives here without its label: DT-001 A6 for the API, the web application and PostgreSQL (`check:database`), DT-020 A1 for the migrator (`one-shot`), DT-057 A7 for the worker (`check:worker`), DT-028 A2 for the translation engine, DT-030 A2 for the PDF engine, DT-054 A4 for the parser sandbox, DT-076 A1 for the Storybook service, DT-077 A1 for the administrator application, and DT-052 A5, DT-032 A6 and DT-034 for the scanner, the transcript service and the speech service when they ship. A fragment that declares volumes and no service, such as the quarantine fragment of DT-050, has nothing to label. The worker's label names a readiness check and no address, because the worker's fragment lands three waves before this ticket: DT-057 gives the container its own `healthcheck`, and this ticket registers the readiness check `worker` behind the name (A7). This ticket owns the one list built from the labels. `tools/health/services.mjs` reads the merged compose configuration and generates `packages/telemetry/src/services.generated.json`, and it fails on a service with no label, with no `healthcheck`, with a `check:<name>` that no registered readiness check carries, or marked `one-shot` without being a dependency of the API with the condition that it completed successfully. The API probes every entry on the health check interval of the deadlines module (DT-095) and `serviceHealth()` returns one row per service with name, state, time of the last check and the failed check's name. The states are `up`, `degraded`, `down`, `completed` for a one-shot service, and `unknown` from process start until the first probe of that service has answered or timed out. The administrator overview (DT-077 A4) reads this function and nothing else.

The worker health endpoint and the API checks are registered through the start-up hook files of this ticket's own directories (`apps/worker/src/health/startup.ts`, `apps/api/src/health/startup.ts`), which the generated barrels discover. No main file is edited.

## Acceptance

A1. When a job is created, the system shall carry one trace id from the HTTP request through the queue to every engine call and provider call of that job, and every log line of the API and the worker for that job shall be one JSON object containing it. → test: apps/api/src/health/trace.int.spec.ts::one trace id links the request, the queue handler and the outgoing calls

A2. The system shall answer a liveness endpoint that depends on the process only, and a readiness endpoint with named checks for database, queue, translation engine, PDF engine, provider key and, when the scanner service is part of the stack, the scanner, where a failed dependency is reported by its name and a missing provider key is reported as degraded. → test: apps/api/src/health/readiness.int.spec.ts::each failed dependency is named and a missing provider key is degraded

A3. The system shall expose a metrics endpoint with queue depth, job durations by terminal state, unit failures and unit deliveries, ledger cost by stage, the count of calls in `outcome_unknown`, the count of runs left running and the bytes read from upload requests, and each value shall equal what a query on a seeded database returns. → test: apps/api/src/ops/metrics.int.spec.ts::metric values equal the seeded rows

A4. Where the caller holds a session of the audience `admin` (DT-043 A8) and `requireAdministrator` (DT-043 A4) passes it, the system shall list jobs that have made no progress for longer than the configured threshold, dead units with their reasons, ledger calls in `outcome_unknown` with job, stage and age, and runs left in the state `requested` or `running` with service, state, recorded attempt, pid, start time and age, and shall answer every other caller as DT-043 does: 401 to a caller with no session of the audience `admin`, and `admin_role_required` to an `admin` session whose account no longer has the role. → test: apps/api/src/ops/on-call-view.int.spec.ts::the on-call view lists a stuck job, a dead unit, an outcome-unknown call, a run left requested and a run left running, a user session gets 401, and an admin session whose role was changed to user gets admin_role_required

A5. The system shall keep one runbook page per alert with the symptom, the query to run and the action to take, and every query in the runbook shall execute against a seeded database and return the rows the page describes. → test: apps/api/src/ops/runbook.int.spec.ts::every runbook query runs and returns the described rows

A6. The system shall write no document text, no translated text, no personal access token, no session token and no provider key to any log, at any level. → test: packages/logger/src/redaction.int.spec.ts::a full job leaves no document text and no secret in the captured logs

A7. When the worker process is running, the system shall answer a worker health endpoint that reports the last successful queue fetch and turns unhealthy when that is older than the configured interval, and shall register the readiness check `worker`, which probes that endpoint and is the check the label `check:worker` of the worker's fragment names. → test: apps/worker/src/health/worker-health.int.spec.ts::a worker that stopped fetching turns unhealthy, the readiness check named worker follows it, and the generator resolves the label of the worker fragment to that check

A8. The system shall return from `serviceHealth()` one row for every service of the merged compose configuration and one for the model provider, each with name, state, time of the last check and the failed check's name, built from the `health.probe` label and the `healthcheck` each fragment declares; a service with no label, with no `healthcheck` or with a `check:<name>` no readiness check carries shall fail the generator by name; a one-shot service shall be `completed`; a service whose probe fails shall be `down` after the configured number of failed probes; and after an API restart every row shall be `unknown` until its first probe ends. → test: apps/api/src/health/service-health.int.spec.ts::the rows equal the services of the compose configuration, a stopped probe target turns down, a one-shot service is completed, and a fresh process reports unknown before the first probe; and `node tools/health/services.mjs --check` exits 0 and exits non-zero on a fixture fragment without the label

## Test plan

Integration tests run the API and the worker in process against a real PostgreSQL, with the engine and the provider faked. Logs are captured from both processes into memory. A6 runs a whole job on a document with a known marker string and a known token, then searches the captured logs for both.

A4 seeds one job with an old last event, one unit moved to the dead state with a reason (one by the failure maximum and one by the delivery cap), one `reserved` ledger row older than the listing window with no `settled` row, one `runs` row in the state `requested` with no pid, and one `runs` row in the running state. It reads them through the DT-018 reader, the queue's status reader and the runs reader of DT-059; this view is the reader of those records for the person on call.

A5 extracts the fenced queries from the files under `docs/runbook/` and runs each one, so a schema change that breaks a runbook page fails the suite.

The statement for DECISIONS.md about what lives outside the repository is written by DT-071.

Mutation for A1: drop the trace id when the job is enqueued; the trace test goes red at the queue handler.

Mutation for A4: remove the age condition from the `outcome_unknown` listing or the listing itself; the on-call view test goes red.

Mutation for A4, runs: leave the runs listing out of the view; the on-call view test goes red on the seeded run.

Mutation for A4, the caller: accept a `user` session of an administrator on the route; the 401 case goes red.

Mutation for A6: log the unit text at debug level; the redaction test goes red.

Mutation for A7: register the readiness check under another name; the generator case goes red on the worker's label.

Mutation for A8: build the rows from a list written by hand in the module; the comparison with the compose configuration goes red on the fixture service the list lacks. Second mutation: report `up` before the first probe; the fresh process case goes red.

A8 is the reader test of the labels the fragment owners write: a label nobody reads would be a record with no reader, so the generator runs in check mode with the other generators in CI (DT-008 A1).

## Out of scope

A metrics store, dashboards, alert routing and log shipping: they belong to the stack outside this repository. Tracing export to an outside collector. A screen: the on-call view of A4 stays an API route, and the screen inventory marks it `api-only`. The overview of the administrator application (DT-077 A4) shows the rows of `serviceHealth()` (A8), and a screen for the on-call rows is the Jobs section (DT-088, not scheduled). Deciding the policy for `outcome_unknown` calls (DT-068). Reaping runs left running (DT-059).

## Open questions

- Which alerts get a runbook page. Default: job stuck, unit dead, `outcome_unknown` present, run left running, queue depth growing, engine down, scanner down, provider key missing or quota reached, storage nearly full.
- Format of the metrics endpoint. Default: the plain text exposition format that common collectors scrape, protected by the internal network or an operator token.
- The stuck threshold. Default: no job event for 10 minutes while the job is `running`.
