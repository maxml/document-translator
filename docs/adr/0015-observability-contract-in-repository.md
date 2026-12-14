---
status: accepted
deciders: the project author
date: 2026-12-14
confidence: medium
---

# 0015 Observability: a contract kept in the repository, against a monitoring stack shipped in compose

## Context and problem statement

An operator who is called at night needs to learn four things: whether each service is up, what a failed request or job did, what is stuck, and what was spent. The question is where the answer comes from. One option is a contract that the services keep and the repository documents: structured logs with a trace id, health endpoints, metrics, an on-call view and a runbook. The other is a monitoring stack (a metrics store, a dashboard and a log store) shipped in the compose file next to the services.

This record separates what a minimal service shows the contract can do (the probe) from what this repository's services do today (read from the code and the runbook). They differ, and the differences are listed under "Exposed signals".

## Decision drivers

- The operator can tell a stuck job from a failed one using only what the repository ships.
- One trace id can follow a request into the queued job and into the handler's log lines.
- Few services in the compose file: the stack that a reviewer starts has to stay small.
- The observability stack and the delivery pipeline are already operated outside this repository, so the repository needs the contract that such a stack reads and not a copy of the stack.

## Considered options

- A contract kept in the repository: structured logs with a trace id, health endpoints, a metrics export, an on-call view and a runbook
- A monitoring stack shipped in compose: a metrics store, a dashboard and a log store started with the services
- Logs and health endpoints only, with no trace id and no metrics

## Decision outcome

Chosen option: a contract kept in the repository, because the questions an operator asks (is it up, what happened to this request or job, what is stuck, what was spent) are answered by what the services write and expose, and a stack in compose would be a second thing to run beside an observability stack that is operated outside the repository. The run shows that a service with no dependency can carry the contract in 59.0 MiB of resident memory (Q6). It did not run the monitoring stack, so it gives no measured cost for the alternative; the choice rests on the drivers above and on the contract being what the outside stack reads, and not on a measured saving.

- What the repository does today falls short of the contract in three places, and this record does not claim otherwise: the services expose no metrics endpoint (metrics leave only as an opt-in push), the worker's log lines carry no trace id, and no code puts a trace id on a queued job. They are listed under "Exposed signals" with the tickets that own them.
- What would make us revisit: an operator who cannot answer the four questions from the runbook alone, or a need to run the stack on one machine for a reviewer.

### Consequences

- Good, nothing is added to the compose file, so the reviewer's stack is the services themselves.
- Good, the contract is small enough to check with a script: one trace id on the request, the queued job and the handler's lines (Q1, Q2, Q3), metrics in the open text format (Q4), health endpoints (Q5).
- Bad, the repository ships no dashboard, no alert rule and no metrics endpoint; an operator reads logs, health answers, SQL queries from the runbook and whatever the outside stack builds from the export (Q8, Q9).
- Bad, the trace id does not yet cross the queue in the product's own code, so a request cannot be followed into the worker's log lines (Q10).
- Bad, the contract is a convention: a service that drops the trace id is caught only by a check like the one in this probe (Q7).

### Measured rows for the choice

- Q1 contract: `trace id on the log line of the HTTP request: 1 line`.
- Q2 contract: `trace id on the line written when the job was queued: 1 line`.
- Q3 contract: `trace id on the log lines of the handler: 2 of 2 lines`.
- Q4 contract: `metrics endpoint parses in the open text format: 7 samples in 4 families, ends with # EOF`.
- Q6 contract: `start time 1081 ms to the first answer, resident memory 59.0 MiB`.

### Measured rows against the choice

- Q7 contract: with the trace id left off the queued job the handler's lines carry it on 0 of 2 lines, so the check is the only thing that keeps the property.
- Q8 repository: the services expose no metrics endpoint and the runbook says so; this is a reading of the repository and not a probe row.
- Q10 repository: the queue and the worker do not use the trace carriers of the telemetry package; this is a reading of the repository and not a probe row.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-063; the memory and start time of a monitoring stack in compose, which was not run
- D2: exposed (yes); ticket: DT-063; a metrics scrape endpoint in the product's services, which they do not have
- D3: exposed (yes); ticket: DT-021; a trace id carried from the API request through the queue to the worker, which the product's code does not do
- D4: exposed (yes); ticket: DT-063; alert rules and an on-call dashboard, which the repository does not ship
- D5: exposed (no); ticket: DT-063; the volume and shape of logs under load

### Exposed signals

What this repository exposes to operations today, read from the code and `docs/runbook/README.md`:

- Structured logs. The API writes one JSON object per line through the logger package, with `ts`, `level`, `service` and `msg`, a closed list of fields and redaction of the rest. The field `trace_id` is stamped from the active tracing span, so it is present only when OTLP tracing is switched on. The worker writes its own JSON lines to stderr with the same four fields and the event's fields, and no `trace_id`.
- Health endpoints. The API answers `GET /healthz/live`, `GET /healthz/ready` (200 with `ok` or `degraded`, 503 with `down`; it names the database and the provider key) and `GET /healthz`. The worker answers `GET /healthz/live` on its internal port. Every compose service has a health check.
- Metrics. An HTTP request counter and timer with three labels (method, route template, status code) is recorded by an interceptor and pushed over OTLP only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. There is no metrics endpoint to scrape.
- Tracing. Spans are exported over OTLP under the same opt-in, through an allow-list exporter. The telemetry package has `injectTraceContext` and `extractTraceContext` for a queued message, and nothing in the queue or the worker calls them.
- An on-call view. There is no dashboard. The view is the job's row and its event log (`jobs`, `job_events`), the unit states, the queue tables and the ledger, read with the queries of the runbook.
- A runbook. `docs/runbook/README.md` lists, for each question (is it up, follow one request, what is the job doing, failed jobs and their codes, money, restart after a crash, the PDF engine), the command or query that answers it, and its last section lists what it does not cover.

### Outside repository

The observability stack and the delivery pipeline are operated outside this repository. This repository ships no metrics store, no dashboard, no log store and no pipeline definition, and it names none. What it owes that outside stack is the contract above: logs it can parse, health answers it can poll, an OTLP export it can receive, and a runbook for the person who is called.

## Pros and cons of the options

### A contract kept in the repository

- Good, the compose file stays the services only, and the contract is checked by a script (Q1 to Q5).
- Good, a service with no dependency carries it in 59.0 MiB (Q6).
- Bad, the dashboard, the alert rules and the metrics endpoint are not in the repository (Q8, D4), and the trace id does not cross the product's queue yet (Q10, D3).

### A monitoring stack shipped in compose

- Good, a reviewer would get a dashboard and a log search from one command (not run).
- Bad, three more containers beside the services, with a memory and start time that this record did not measure (D1).
- Rejected because: it adds services to the stack a reviewer starts, against the driver of few services, and an observability stack already exists outside the repository, so a second one would be run for no reader; its cost was not measured, so this is reasoning and not a run.

### Logs and health endpoints only

- Good, nothing to build beyond what exists.
- Bad, a request cannot be followed into the queued job and the handler without the trace id (Q2, Q3, Q7), and there are no metrics for the outside stack to read (Q4).
- Rejected because: it fails the driver that one trace id follows a request into the worker, and the probe shows the extra work is small (Q1 to Q4 on a service of 59.0 MiB).

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Does the trace id of the request appear on the HTTP request's log line | Contract | `trace id on the log line of the HTTP request: 1 line` | run-output.txt:trace id on the log line of the HTTP request |
| Q2 Does the same trace id appear when the job is queued | Contract | `trace id on the line written when the job was queued: 1 line` | run-output.txt:trace id on the line written when the job was queued |
| Q3 Does the same trace id appear on the log lines of the handler | Contract | `trace id on the log lines of the handler: 2 of 2 lines` | run-output.txt:trace id on the log lines of the handler |
| Q4 Does the metrics endpoint parse in the open text format | Contract | `7 samples in 4 families, ends with # EOF` | run-output.txt:metrics endpoint parses |
| Q5 Do the health endpoints answer | Contract | `live 200, ready 200` | run-output.txt:health endpoints answer |
| Q6 What do the memory and start time of the service come to | Contract | `start time 1081 ms to the first answer, resident memory 59.0 MiB` | run-output.txt:service: start time |
| Q7 When the trace id is left off the queued job, does the run go red on the handler's lines | Contract with the mutation | `trace id on the log lines of the handler: 0 of 2 lines`, and the run ends with a failed check | mutation-drop-trace.txt:FAIL: trace id |
| Q8 Does the repository expose a metrics endpoint | Repository | no; metrics leave only as an opt-in OTLP push | not a probe row: docs/runbook/README.md, introduction |
| Q9 Does the repository ship a dashboard or an alert rule | Repository | no; the on-call view is the job row, its event log and the runbook queries | not a probe row: docs/runbook/README.md, introduction |
| Q10 Does the product's queue or worker carry the trace id | Repository | no; the worker's lines have no trace id and nothing calls the telemetry carriers | not a probe row: packages/telemetry/README.md, section on trace context carriers |

## Not tested

- The monitoring stack in compose: it was not run, so its memory and start time are not in this record.
- The product's API and worker: the probe's service is a stand-in with an in-process queue, so the trace id was not followed through the real queue tables and a second process.
- Alert rules, a dashboard, and an OTLP export received by a collector.
- Log volume and the cost of structured logging under load.
- That the runbook answers the four questions for someone who has not read the code.

## Known differences not measured

- D1: the memory and start time of a monitoring stack in compose.
- D2: a metrics scrape endpoint in the product's services.
- D3: a trace id carried from the API request through the queue to the worker in the product's own code.
- D4: alert rules and an on-call dashboard.
- D5: the volume and shape of logs under load.

## Reproduce

Run `tools/probes/observability-contract/run.sh`. The committed output of the quoted run is under `tools/probes/observability-contract/output/`. Every row of the results table that quotes a number names, in its Output cell, the lines of the committed output that hold it, as `file:locator` references. The file is `run-output.txt` and the locator is a text that selects the line. The rows Q8 to Q10 are readings of the repository and quote no number.

The run needs Node. The monitoring-stack part of the probe needs Docker and is switched on with `--with-stack`; it was not run for this record. `tools/probes/observability-contract/run.sh --mutation` leaves the trace id off the queued job and its output is `mutation-drop-trace.txt`.

## Links

- `docs/runbook/README.md`
- `packages/telemetry/README.md`
- DECISIONS.md, "What was cut or left outside"
