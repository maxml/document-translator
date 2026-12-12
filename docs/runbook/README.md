# Runbook

What to look at when the service misbehaves. Everything here is something that exists in the repository today: two health endpoints per service, structured logs, the job event log, the queue tables and the ledger. There is no dashboard, no metrics endpoint and no alert rules in this repository, and no page is written for a component that does not exist (PDF engine, scanner, parser sandbox).

Queries run in `psql` against the application database. Under the default compose file that is `docker compose exec postgres psql -U <user> -d <database>` with the values of `.env`. Replace `<job id>` with the id the API returned.

## 1. Is it up

| Check | What it tells you |
| --- | --- |
| `GET http://localhost:4000/healthz/live` | The API process answers. It checks nothing else. |
| `GET http://localhost:4000/healthz/ready` | `200` with `status` `ok` or `degraded`, `503` with `status` `down`. The body names each check: `db` (the database answers a ping) and `provider_key` (`degraded` when `OPENAI_API_KEY` is empty; the value is never shown). The body also carries `uptime`, `version` and `gitSha` when `GIT_SHA` is set. |
| `GET http://localhost:4000/healthz` | Same as ready for the database only. |
| Worker `GET /healthz/live` on its internal port 4100 | The worker process answers. It does not say the worker is fetching work: for that look at section 3. |
| `docker compose ps` | Every service has a compose healthcheck (API on `/healthz/live`, worker on port 4100, the engine on its own `/health`). A service that is `unhealthy` or restarting is the first suspect. |

If readiness says `db: down`, nothing else matters until the database is back: the API, the worker and the queue all live in it.

## 2. Follow one request

Every log line is one JSON object. A line carries only fields from a closed list (`packages/logger/src/fields.ts`): `ts`, `level`, `service`, `env`, `msg`, `trace_id`, `span_id`, `name`, `reqId`, `requestId`, `http.method`, `http.route`, `http.status`, `http.duration_ms`, `err.name`, `err.code`, `err.stack`, `err.message` and a few more. A value that does not fit its rule is written as `[redacted]` and the key stays, so you can see a field was there. Document text, tokens and keys are not logged. Messages are fixed texts from a registry, so search by `msg` or by `err.code`, not by free text.

```
docker compose logs --no-log-prefix api worker | grep '"level":"error"'
docker compose logs --no-log-prefix api worker | grep '"err.code":"unit_dead"'
```

The API reports a failed request as `application/problem+json` with a `code`; the same code is in `err.code` of the log line. The user's `Idempotency-Key` is not logged, so find the job through the database (section 3).

## 3. What is the job doing

The job row carries the state and, when it failed, the code. The event log says what happened in order.

```sql
SELECT id, state, error_code, source_language, target_language, low_confidence_count, deadline_at, created_at
FROM jobs WHERE id = '<job id>'::uuid;

SELECT seq, kind, state, payload, created_at
FROM job_events WHERE job_id = '<job id>'::uuid ORDER BY seq;
```

States: `received`, `checking`, `queued`, `running`, `succeeded`, `failed`, `cancelled` (nothing sets `cancelled`). Event kinds the worker and the state function write: `state_changed` (with the new state in `state`), `unit_done` and `output_stored`.

Units of the job, by state (`pending`, `running`, `done`, `dead`):

```sql
SELECT u.state, count(*) AS units
FROM units u JOIN documents d ON d.id = u.document_id
WHERE d.job_id = '<job id>'::uuid GROUP BY u.state ORDER BY u.state;
```

### A stuck job

A job that is not `succeeded` or `failed` and has had no event for a long time. The job deadline (`jobs.deadline_at`) fails it by itself with `job_deadline_exceeded`, so a job past its deadline that is still `running` means the worker that sweeps deadlines is down.

```sql
SELECT j.id, j.state, j.deadline_at,
       now() - COALESCE(max(e.created_at), j.created_at) AS idle_for
FROM jobs j LEFT JOIN job_events e ON e.job_id = j.id
WHERE j.state IN ('received', 'checking', 'queued', 'running')
GROUP BY j.id ORDER BY idle_for DESC LIMIT 20;
```

Then the queue items of that job (the queue is pg-boss in the `pgboss` schema; one queue per item kind: `prepare`, `unit`, `finalize`):

```sql
SELECT name, state, retry_count, retry_limit, created_on, started_on, heartbeat_on, completed_on
FROM pgboss.job
WHERE data->>'jobId' = '<job id>' ORDER BY created_on DESC LIMIT 20;
```

Reading it: items in `created` or `retry` that do not move while none is `active` mean no worker is fetching, so check `docker compose ps worker` and the worker logs. An `active` item whose `heartbeat_on` is old belongs to a worker that died; the queue hands it to another worker after its expiry, no action is needed unless no worker is running. Queue depth overall:

```sql
SELECT name, state, count(*) AS items, min(created_on) AS oldest
FROM pgboss.job WHERE state NOT IN ('completed', 'cancelled')
GROUP BY name, state ORDER BY name, state;
```

### Dead units

A unit that failed too often or was delivered too often is marked dead and fails the job with `unit_dead`.

```sql
SELECT d.job_id, u.id, u.position, u.dead_reason, u.failure_count, u.delivery_count
FROM units u JOIN documents d ON d.id = u.document_id
WHERE u.state = 'dead' ORDER BY d.job_id, u.position LIMIT 50;
```

## 4. Failed jobs and what each code means

```sql
SELECT error_code, count(*) AS jobs, max(created_at) AS latest
FROM jobs WHERE state = 'failed' AND created_at > now() - interval '1 day'
GROUP BY error_code ORDER BY jobs DESC;
```

The user sees a fixed message and next step for each code (catalogues in `packages/shared-types/src/errors/`). For the operator:

| Code | Meaning | What you do |
| --- | --- | --- |
| `job_deadline_exceeded` | The job outlived the deadline stored at acceptance. | If many jobs fail this way, the worker or the engine is slow or down: sections 1 and 3. A single large file is a user matter. |
| `unit_dead` | A unit hit its failure maximum or delivery cap. The reason is in `units.dead_reason`. | Read the reason in the dead-unit query. |
| `handler_deadline_exceeded` (dead reason) | A handler ran past its deadline and was cancelled. | The engine is slow: check `docker compose logs translate-engine` and its health. |
| `handler_failed` (dead reason) | The handler threw. The unit is retried until the failure maximum. | Find `err.code` in the worker logs at the time. |
| `delivery_limit` (dead reason) | The item was delivered more times than allowed without finishing, typically a worker that keeps being killed. | Look for restarts of the worker (OOM, kill) in `docker compose ps` and the host log. |
| `engine_unavailable` / `engine_timeout` / `engine_bad_output` | The translation engine did not answer, was too slow, or answered with something the response check refused. | Engine container health and logs. `engine_bad_output` on single blocks is expected now and then: the block keeps its source text and counts in `low_confidence_count`, the job still succeeds. |
| `unsupported_language_pair` | The engine has no model for the pair. Only English, Ukrainian and German are installed. | None: the user picks another pair. |
| `storage_full`, `storage_write_failed` | The file store volume has no room or a write failed. | `docker system df`, the free space of the volume, then the API and worker logs. |
| `translation_output_failed` | The translated document could not be written or stored. | Worker log for the job; storage first. |
| `empty_document`, `empty_file`, `file_too_large`, `unsupported_type`, `invalid_utf8`, `binary_in_text`, `input_too_large`, `nesting_too_deep`, `parse_timeout` | The input is the problem. They are refusals the user sees at upload or in the status. | None, unless the rate suddenly rises. |
| `idempotency_conflict` (409) | The same `Idempotency-Key` was sent with a different file. | A client bug. |
| `provider_*` | The model provider. Only relevant once the improvement stage is wired. | Provider status, quota, key. |

## 5. Money: the ledger

Every engine call and model call is a pair of rows in `ledger_events`: `reserved` before the call, `settled` after it. A `reserved` row with no `settled` row is a call whose outcome is unknown: it may have been paid for with no result stored. Cost is stored in micro-dollars; a settled call with no known price has `cost_micros` NULL and is never counted as zero.

Calls with no settlement older than ten minutes (the engine's own unfinished calls are free and are simply sent again after a restart):

```sql
SELECT r.job_id, r.stage, r.subject_id, r.attempt, r.created_at, now() - r.created_at AS age
FROM ledger_events r
WHERE r.event = 'reserved' AND r.created_at < now() - interval '10 minutes'
  AND NOT EXISTS (
    SELECT 1 FROM ledger_events s
    WHERE s.job_id = r.job_id AND s.subject_id = r.subject_id AND s.turn_index = r.turn_index
      AND s.stage = r.stage AND s.attempt = r.attempt AND s.event = 'settled')
ORDER BY r.created_at LIMIT 50;
```

Cost of one job by stage (the same query the measurement command uses):

```sql
SELECT r.stage, count(*) AS attempts,
       COALESCE(sum(s.cost_micros), 0) AS cost_micros,
       count(*) FILTER (WHERE s.event = 'settled' AND s.cost_micros IS NULL) AS unpriced,
       count(*) FILTER (WHERE s.id IS NULL) AS possibly_paid
FROM ledger_events r
LEFT JOIN ledger_events s ON s.job_id = r.job_id AND s.subject_id = r.subject_id AND s.turn_index = r.turn_index
  AND s.stage = r.stage AND s.attempt = r.attempt AND s.event = 'settled'
WHERE r.job_id = '<job id>'::uuid AND r.event = 'reserved'
GROUP BY r.stage ORDER BY r.stage;
```

A job stops spending when it reaches its cap (`LLM_JOB_CAP_MICROS`), so a runaway bill is bounded per job, not per day.

## 6. Restart after a crash

What the code is built to do, not yet shown by a run of the whole stack (that run has not been completed): a restart of the worker should be safe at any moment. A killed worker's items return to the queue after their expiry plus the supervision interval, writes by a worker that no longer holds an item are refused, and finished units are found again in the engine memo (`translation_memo`). If the database volume is lost, the job rows and files are lost with it: files live on Docker volumes of one host with no backup.

## 7. Not covered

No page exists for a scanner, a PDF engine, a parser sandbox, a metrics endpoint or alert rules, because none of them is part of this repository's running stack. Add a page when the component lands.
