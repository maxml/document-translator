# Runbook

What to look at when the service misbehaves. Everything here is something that exists in the repository today: two health endpoints per service, structured logs, the job event log, the queue tables and the ledger. There is no dashboard, no metrics endpoint and no alert rules in this repository, and no page is written for a component that does not exist (scanner, parser sandbox). The PDF engine is part of the default stack and has its own section (7).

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

Every log line is one JSON object with `ts`, `level`, `service` and `msg`, and an error code nested as `"err":{"code":"..."}`. The two services write it differently.

The API writes through the logger package (`packages/logger`). A line carries only fields from a closed list (`packages/logger/src/fields.ts`); a value that does not fit its rule is written as `[redacted]` and the key stays, so you can see a field was there. Document text, tokens and keys are not logged. Messages are fixed texts from a registry, so search by `msg` or by the code, not by free text. The API reports a failed request as `application/problem+json` with a `code`; the same code is in `err.code` of the log line. The user's `Idempotency-Key` is not logged, so find the job through the database (section 3).

The worker writes its own lines to stderr (`apps/worker/src/runtime/log-line.ts`): the same four fields, then `event` (equal to `msg`) and the fields of that event, listed in the table below. Only the events that name a code (`handler_failed`, `handler_deadline_exceeded`, `unit_dead`) have `err.code`; they and `stale_attempt` and `failure_not_recorded` carry `itemId` and `kind`, and the first three also `jobId` and `unitId`. `fetch_failed` carries `kind` and `message`, `job_reaper_failed` only `message`. The worker does not use the closed field list and its lines are not redacted by it; they carry ids, event names, codes and, for the three events that report an infrastructure error (`failure_not_recorded`, `fetch_failed`, `job_reaper_failed`), the error's message, never document text. Level `error` is a failure an operator acts on, `warn` an event that is normal under contention (`stale_attempt`: a worker wrote after its item was taken, and was refused). The events:

| Event | Level | Meaning |
| --- | --- | --- |
| `handler_failed` | error | A handler threw. `err.code` is the thrown error's code, or `handler_failed` when it had none. The unit is retried until the failure maximum. |
| `handler_deadline_exceeded` | error | A handler ran past its deadline and was cancelled. |
| `unit_dead` | error | The unit is dead and the job fails with `unit_dead`; `reason` is `handler_failed`, `handler_deadline_exceeded` or `delivery_limit`. |
| `result_store_failed` | error | The translated Markdown document could not be stored and the job failed. `err.code` is `storage_full` when the volume is out of space (the job ends with that code) and `translation_output_failed` otherwise; `cause_code` is the errno of the file system when there is one (for example `EIO`). A PDF job that cannot store its result writes `pdf_run_failed` (level error, `err.code` `storage_full`) instead. |
| `failure_not_recorded` | error | A failure could not be written to the database (it is in `message`). The item comes back after its expiry. |
| `fetch_failed` | error | The worker could not fetch from the queue. |
| `job_reaper_failed` | error | The sweep that fails jobs past their deadline could not run. |
| `stale_attempt` | warn | A write was refused because the item belongs to another attempt. Usually harmless. |

```
docker compose logs --no-log-prefix api worker | grep '"level":"error"'
docker compose logs --no-log-prefix worker | grep '"event":"unit_dead"'
docker compose logs --no-log-prefix api worker | grep '"code":"engine_bad_output"'
```

The first line finds failures in both services; the second finds the dead units of the worker with their job and unit ids; the third finds one code wherever it is logged. Only the lines written after this change carry these fields.

## 3. What is the job doing

The job row carries the state and, when it failed, the code. The event log says what happened in order.

```sql
SELECT id, state, error_code, source_language, target_language, low_confidence_count, deadline_at, created_at
FROM jobs WHERE id = '<job id>'::uuid;

SELECT seq, kind, state, payload, created_at
FROM job_events WHERE job_id = '<job id>'::uuid ORDER BY seq;
```

States: `received`, `checking`, `queued`, `running`, `succeeded`, `failed`, `cancelled` (nothing sets `cancelled`). Event kinds the worker and the state function write: `state_changed` (with the new state in `state`), `unit_done`, `output_stored`, `item_failure` (a failed delivery of an item that is not a unit, a `pdf-run` among them) and `improvement` (one per flagged unit or string that the model repair handled, with its outcome).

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

Then the queue items of that job (the queue is pg-boss in the `pgboss` schema; one queue per item kind: `prepare`, `unit`, `finalize` for Markdown and `pdf-run` for a PDF):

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

A PDF job has no unit rows: its one `pdf-run` item that fails too often fails the job with `unit_dead` all the same, and the query above shows nothing for it. The failed deliveries of that item are job events, and the worker log has the `handler_failed` and `unit_dead` events with `"kind":"pdf-run"`:

```sql
SELECT seq, payload, created_at FROM job_events WHERE job_id = '<job id>'::uuid AND kind = 'item_failure' ORDER BY seq;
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
| `handler_failed` (dead reason) | The handler threw. The unit is retried until the failure maximum. | Find the worker's `handler_failed` events for the job (`jobId`) and read `err.code`. |
| `delivery_limit` (dead reason) | The item was delivered more times than allowed without finishing, typically a worker that keeps being killed. | Look for restarts of the worker (OOM, kill) in `docker compose ps` and the host log. |
| `engine_unavailable` / `engine_timeout` / `engine_bad_output` | The translation engine did not answer, was too slow, or answered with something the response check refused. | Engine container health and logs. These three are errors of the call, not refused answers: the unit is retried and, after the failure maximum, marked dead, and the job fails with `unit_dead` (worker events `handler_failed` with the code, then `unit_dead`). `engine_bad_output` means the engine's answer could not be used as an answer: not JSON, an unexpected status, no `translatedText` or an empty one for a non-empty text, or a malformed language list. An answer that arrives but fails the response check (a lost number or marker, a list of language names, the wrong script) is a different thing: the block keeps its source text, counts in `low_confidence_count`, and the job still succeeds. |
| `unsupported_language_pair` | The engine has no model for the pair. Only English, Ukrainian and German are installed. | None: the user picks another pair. |
| `storage_full`, `storage_write_failed` | The file store volume has no room or a write failed. | `docker system df`, the free space of the volume, then the API and worker logs. |
| `translation_output_failed` | The translated document could not be written or stored. | Worker log for the job; storage first. |
| `empty_document`, `empty_file`, `file_too_large`, `unsupported_type`, `invalid_utf8`, `binary_in_text`, `input_too_large`, `nesting_too_deep`, `parse_timeout` | The input is the problem. They are refusals the user sees at upload or in the status. | None, unless the rate suddenly rises. |
| `idempotency_conflict` (409) | The same `Idempotency-Key` was sent with a different file. | A client bug. |
| `pdf_corrupt` (422), `pdf_encrypted` (422), `pdf_scanned` (422), `pdf_too_many_pages` (413) | The PDF is the problem: damaged or not a PDF, password protected, no text layer (a scan), more pages than allowed. The engine service finds this when it reads the file, and the job fails with the code and no output. | None, unless the rate suddenly rises. |
| `pdf_engine_failed` (502) | The PDF engine ran and produced no output file, or the service reported something that is not one of the codes above. | Section 7: the engine's log of the run and the service log. |
| `pdf_engine_timeout` (504) | The run outlived its deadline: the start-up allowance (`PDF_STARTUP_S`, 360) plus `PDF_PER_PAGE_S` (15) for each page. | A large file is a user matter. If small files time out, the engine service is slow or starved: section 7. |
| `pdf_output_invalid` (502) | The engine's output did not open, its page count differs from the input, or a page that had text has none. | Report the document; section 7 for the engine log. |
| `provider_unavailable`, `provider_timeout`, `provider_quota`, `provider_refused`, `provider_invalid_request`, `provider_not_configured`, `provider_aborted` | The model provider, in the repair stage. They never fail a job: the machine translation stands and the repair record says why (`improvements.note`). | Provider status, quota, key (`OPENAI_API_KEY`). Section 5 has the query. When the provider answered with an HTTP error, `improvements.note` carries what it said after the reason, for example `provider_invalid_request status=400 code=model_not_found type=invalid_request_error param=model`; the worker log has the same in an `improve_provider_failure` line. |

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

The job cap (`LLM_JOB_CAP_MICROS`) bounds what is reserved before a call, using the call's estimate; it is not a hard ceiling on the money spent. A settled call can cost more than its estimate, so a job can end above the cap (`packages/ledger/src/review-probes.int.spec.ts` pins this: "the cap bounds estimates"). The one paid stage is the model repair (ledger stage `improve`), and it runs only when `OPENAI_API_KEY` is set in `.env` (the readiness check shows `provider_key` as `degraded` while it is empty, and the repair records say `provider_not_configured`). The engine stage (`engine`) is local and costs nothing. In the tests the model is a fake and the live check against the real provider has not been run, so the repository shows no real spend. There is no daily cap.

What the repair did with a job's flagged units or strings, and why it did not improve the rest (`improved` is an edit that passed the check, `kept_engine` and `skipped` leave the machine translation in place, and `note` names the reason, for example a provider code, a turn limit or `provider_not_configured`):

```sql
SELECT outcome, note, count(*) AS records, sum(turns) AS turns
FROM improvements WHERE job_id = '<job id>'::uuid
GROUP BY outcome, note ORDER BY records DESC;
```

When the provider itself refused a request, the note is the reason followed by what the provider said, in short fields only: `status` (the HTTP status), `code`, `type` and `param` of its error object, whichever it sent. For example `provider_invalid_request status=400 code=model_not_found type=invalid_request_error param=model` means the model name in the settings is wrong, and `provider_invalid_request status=401 code=invalid_api_key` means the key is. The provider's message text, its headers and the key are never stored, because the message can repeat document text. The same fields are in the job's `improvement` event (`note`) and in one worker log line per failed string, `{"event":"improve_provider_failure","job_id":...,"provider_status":400,"provider_code":"model_not_found","provider_type":"invalid_request_error","provider_param":"model",...}` on the worker's stderr. To list the provider refusals of a job:

```sql
SELECT subject_id, note FROM improvements
WHERE job_id = '<job id>'::uuid AND note LIKE 'provider\_%' ORDER BY subject_id;
```

## 6. Restart after a crash

A restart of the worker is safe at any moment. The end-to-end suite `e2e/resilience.e2e.spec.ts` shows it on the compose stack (see criterion 2 of the top-level README): a SIGKILL of the worker, of the whole stack with its volumes kept, a restart of PostgreSQL and of the translation engine during a Markdown job, and a SIGKILL of the worker and of the PDF engine during a PDF job, each end with the job succeeded and its repeated engine calls within the calls open at the kill. Not run: a kill of the API alone or of the whole stack during a PDF job, and a kill while the result file is being written. A killed worker's items return to the queue after their expiry plus the supervision interval, writes by a worker that no longer holds an item are refused, and finished units are found again in the engine memo (`translation_memo`). If the database volume is lost, the job rows and files are lost with it: files live on Docker volumes of one host with no backup.

## 7. The PDF engine

A PDF job runs through the service `pdf-engine` (`compose/pdf-engine.yml`, the engine pdf2zh-next from an image pinned by digest, started by a small supervisor). It sits on the internal network `pdf-internal`, which has no route out; its only other member is the worker, which has a fixed address on it (`10.88.88.2` unless `PDF_NETWORK_WORKER_ADDRESS` says otherwise) and answers the engine's string-by-string translation calls there. The service's port 8090 is not published to the host, so look at it from inside the container. A PDF takes minutes, not seconds: the allowance is `PDF_STARTUP_S` (360) plus `PDF_PER_PAGE_S` (15) for each page, and the service runs one document at a time (`PDF_MAX_RUNS`, 1), so a second PDF waits in the queue behind the first. Waiting is not a fault; a PDF job in `running` with its `pdf-run` item `active` is normal until its deadline.

Is it up (the second command is the compose healthcheck of the service):

```
docker compose ps pdf-engine worker
docker compose exec pdf-engine python -c 'import urllib.request; print(urllib.request.urlopen("http://127.0.0.1:8090/healthz", timeout=3).read().decode())'
```

The first command shows `healthy` for both; the second prints `{"status": "ok"}`. If the engine is restarting, read its log with `docker compose logs --no-log-prefix pdf-engine`: the service refuses to start when its engine command is not set, and says which setting. The memory and process limits (`PDF_ENGINE_MEMORY_LIMIT`, 4g, and `PDF_ENGINE_PIDS_LIMIT`, 512) are defaults, not measured values; a run that ends without an output file is `pdf_engine_failed`, whatever the cause.

What one run is doing. The service keeps a directory per run under `/work`, named by a run token that only the worker holds, and the engine's own output for the run is in `engine.log` there. The directory is removed as soon as the worker has collected the result, failed or not (one nobody collected is removed after an hour), so after a failure there is no engine log to read: the record of a finished run is the job's code and events, and the service log, which holds only start-up refusals and a line `run <token> failed` for an error inside the supervisor. For a run that is still going and looks stuck, read the directory while it is there:

```
docker compose exec pdf-engine python -c 'import os; print(sorted(os.listdir("/work")))'
docker compose exec pdf-engine python -c 'print(open("/work/<run token>/engine.log", errors="replace").read()[-4000:])'
```

The job's own record is in sections 3 and 4: the job row and its events, the queue item of kind `pdf-run`, and the codes `pdf_corrupt`, `pdf_encrypted`, `pdf_scanned`, `pdf_too_many_pages`, `pdf_engine_failed`, `pdf_engine_timeout` and `pdf_output_invalid`. A run that ends with strings the engine got no answer for (the worker's bridge was unreachable, or a call was cut) is not a result: the item is delivered again, and strings already stored in the memo are answered with no engine call, so only the layout work is repeated. After the failure maximum the job fails with `unit_dead` (the `item_failure` events show each try).

On success the `output_stored` event carries `format` `pdf`, the output size and `kept_source`, the number of strings that stayed in the source language; `jobs.low_confidence_count` holds the same number, and `documents.kept_source` holds the list of those parts with their source text (shown to the owner as `kept_strings` of `GET /jobs/:id`; the event never carries the text). A string whose engine answer was refused, or came back unchanged (from three words and twelve letters), goes to the model repair when a key is set (section 5); a refused one with no accepted repair is translated sentence by sentence through the engine, also when no key is set, and only a sentence that still fails keeps its source text. The repair is bounded: no new repair starts 120 s after the first flagged string of a run (an accepted string that the rule leaves alone does not open the window), the model gets 60 s per string, the whole path of one string 150 s, and a worker repairs two strings at once; a string that runs out of its 150 s keeps its source text. The flagged strings that did not get the model are counted and shown, never dropped silently: the `output_stored` event carries `flagged_not_sent` and `flagged_not_sent_reasons` (`run_budget`: the window had closed when the string asked; `slots_busy`: it waited for a slot until the window closed), and `GET /jobs/:id` shows `flagged_not_sent` as the sum of that count and the `improvements` records that say no request was sent (`provider_not_configured`, `turn_store_unavailable`, `budget_exceeded` on the first turn, `step_error`). A string whose request went out and then ran out of its 60 s has a record with the note `run_timeout` and is not counted as not sent. Such a string keeps the engine's output: its sentence-by-sentence answer, or its source text. An engine that cannot be reached is never counted as kept source: the string stays unanswered and the item is delivered again (an `item_failure` event). `improved_blocks` counts the strings the model repaired, and a string that kept any sentence in the source language is counted in `low_confidence_count`.

If the worker does not start with `Address already in use` on a host that runs a second copy of the stack, the two stacks share the fixed range of `pdf-internal`. Give the second one its own range with `PDF_NETWORK_SUBNET`, `PDF_NETWORK_WORKER_ADDRESS` and `PDF_NETWORK_AUTO_RANGE` and check the set with `node tools/submodules/pdf-network.mjs`.

## 8. Not covered

No page exists for a scanner, a parser sandbox, a metrics endpoint or alert rules, because none of them is part of this repository's running stack. Add a page when the component lands.
