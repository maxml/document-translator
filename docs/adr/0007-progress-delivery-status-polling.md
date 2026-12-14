---
status: accepted
deciders: the project author
date: 2026-12-14
confidence: medium
---
# 0007 Progress delivery: polling the status resource, not a stream

## Context and problem statement

A person who starts a translation sees it advance, and the page has to survive a reload, a second tab, a dropped connection and a restart of the API. The brief announces that containers are killed and restarted during a run.

What the code does, read on 2026-12-14. The job page asks `GET /jobs/:id` every 1500 ms until the state is final (`apps/web/src/layers/features/job/model/useJobPolling.ts`). A request that gets no answer is retried after a pause that doubles with each failure up to 10 seconds, a `Retry-After` from the server is honoured up to 300 seconds, a refusal that is not 408, 425, 429 or a server error ends the polling, and the last status stays on screen while the connection is lost. The job is identified by its id alone, so a reload or a second tab shows the same state. The API has one progress read, `GET /jobs/:id` (`apps/api/src/jobs/jobs.controller.ts`), which returns the state, the units done and dead and the last event row (`last_event` with its sequence number, kind and state). The API has no route that streams events: no route answers with `text/event-stream` apart from the MCP endpoint, which belongs to the MCP package.

The worker and the job transition function write `job_events` rows with a per-job sequence number (`UNIQUE (job_id, seq)`), so a durable event log exists in the database. Nothing streams it.

This record compares three ways to deliver progress. Only the first is built. A stream with an event log was written as a stand-in in the probe to measure what it would have done; WebSocket was not run.

The ticket that planned this record described Server-Sent Events over a durable event log as the choice. The code did not follow that plan: the stream ticket (DT-044) was not built, and the delivered choice is polling. This record states the delivered choice and what the probe measured for the alternative.

## Decision drivers

- A dropped connection, a reload or a restart of the API loses no state and shows none twice.
- The server is the only record of a job; the page holds no progress of its own.
- Few moving parts between the browser and the database (no long-lived connection to keep alive through a proxy).
- Progress that is as current as a person watching a job of minutes needs.

## Considered options

- Polling the status resource `GET /jobs/:id` every 1.5 seconds
- Server-Sent Events over a durable event log, with the status resource as the source of truth
- WebSocket

## Decision outcome

Chosen option: polling the status resource, because the state of a job is read from the one record that the server keeps, a failed request costs one retry, and the measured price is a delay of up to one polling interval (850 ms on average and 1307 ms at most in the run) and about four requests for a job of under four seconds.

The status resource is the source of truth in every option: a stream, if it were added, would be a view of rows that `GET /jobs/:id` also reports.

What would make us revisit: a job page that has to show per-unit progress several times a second, a measured load on the API from pollers (DT-061), or a requirement for the final state within a few hundred milliseconds.

### Consequences

- Good, no state lives in a connection: after two destroyed connections the poller still saw the final state (Q1) and after a kill and start of the server process it still did (Q2).
- Good, one request per interval and no reconnect logic beyond the retry pause; no long-lived connection to hold through a proxy.
- Bad, the final state is seen up to one interval late: a mean of 850 ms and at most 1307 ms against 8 ms and 25 ms for a stream (Q6, Q7).
- Bad, a job of under four seconds costs about 4 requests where a stream costs one connection (Q6, Q7).
- Bad, the load on the API grows with the number of open job pages, and this was not measured.

### Measured rows for the choice

- Q1 polling: the first 2 status requests had their connection destroyed and the poller still ended with `final state seen: succeeded` after 3 requests.
- Q2 polling: the server process was killed once and started again on its log file, and the poller ended with the final state after one failed request.
- Q4 stream, for comparison: a durable log is what makes a stream resume after a restart, which polling needs no log for.

### Measured rows against the choice

- Q6 polling: 4.0 requests per job and a mean delay of 850 ms to see the final state, 1307 ms at most.
- Q7 stream: 1.0 request per job and a mean delay of 8 ms, 25 ms at most.
- Q3 stream: dropped twice and resumed with `Last-Event-ID`, ids 1 to 30 with no gap and no duplicate; polling gives no per-event sequence at all.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-061; the number of open job pages polling at once and the load they put on the API
- D2: exposed (no); ticket: DT-044; WebSocket: not run, and nothing in the product needs messages from the page to the server on the same connection
- D3: exposed (yes); ticket: DT-061; a stream through a reverse proxy with buffering or an idle timeout: no proxy was in the path, and the product has no stream to put behind one
- D4: exposed (yes); ticket: DT-044; the stream was run on a file log and not on the `job_events` table, so its reads from the database were not measured

## Pros and cons of the options

### Polling the status resource

- Good, the answer is the server's record of the job, so a reload, a second tab and a restart show the same state (Q1, Q2).
- Bad, the final state arrives up to one interval late (Q6) and every open page costs a request per interval.

### Server-Sent Events over a durable event log

- Good, a drop and a restart of the server process are resumed from the last event id with no gap and no duplicate (Q3, Q4), and the delay is milliseconds (Q7).
- Bad, it needs a route that holds a connection and a reader of `job_events` that is not built, and it behaves differently behind a proxy (D3, D4).
- Rejected because: the stream route was not built in this delivery and the delay it removes (Q6, Q7) is small against a job that takes minutes; the cost is named above and is a reason to revisit, not a defect of the delivered product.

### WebSocket

- Good, a connection that carries messages in both directions (D2).
- Bad, it needs a connection and resume rules of its own, and the product sends nothing from the page to the server while a job runs.
- Rejected because: nothing in the product needs the second direction, and it was not run.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 Does a poller reach the final state when the first 2 status requests lose their connection | polling | `requests 3, failed 2, final state seen: succeeded` | sse-resume/run-output.txt:A1 polling |
| Q2 Does a poller reach the final state when the server process is killed once and started again on its log file | polling | `requests 3, failed 1, final state seen: succeeded` | sse-resume/run-output.txt:A2 polling |
| Q3 Does a stream dropped twice resume with the last event id without a gap | stream | `connections 3`, ids 1 to 30; `contiguous: yes, events received 30 of 30, duplicates 0` | sse-resume/run-output.txt:B1 stream; sse-resume/run-output.txt:B1 contiguous |
| Q4 Does a stream resume after the server process is killed and started again on a durable log | stream | `connections 6`; `contiguous: yes, events received 30 of 30, duplicates 0` | sse-resume/run-output.txt:B2 server; sse-resume/run-output.txt:B2 contiguous |
| Q5 Mutation: the server ignores Last-Event-ID, is the sequence still contiguous | stream | `contiguous: no, events received 36 of 30, duplicates 6` | sse-resume/run-output.txt:B3 contiguous |
| Q6 How many requests and how long until the page sees the final state, 8 jobs of 3.0 to 4.3 seconds | polling | `requests per job 4.0`, mean delay `850 ms`, largest `1307 ms`, interval 1.5 s | sse-resume/run-output.txt:C1 polling |
| Q7 The same 8 jobs followed by a stream | stream | `requests per job 1.0`, mean delay `8 ms`, largest `25 ms` | sse-resume/run-output.txt:C2 stream |

## Not tested

- WebSocket was not run.
- A reverse proxy, HTTP/2, compression and an idle timeout in front of a stream.
- Many pages polling at once, and the load that puts on the API.
- A stream read from the `job_events` table of the database: the stand-in server keeps its log in a file and stands in for the worker.
- Events produced while the server process is down: in the stand-in the producer stops with the server.
- The real web page and API: the polling client is the probe's copy of the retry formula, checked against the values in the web app's own test, and the server is the probe's stand-in.

## Known differences not measured

- D1: the number of open job pages polling at once and the load they put on the API.
- D2: WebSocket: a connection that carries messages in both directions.
- D3: a stream through a reverse proxy with buffering or an idle timeout.
- D4: a stream that reads the `job_events` table of the database.

## Reproduce

Run `tools/probes/sse-resume/run.sh`. The committed output of the quoted run is under `tools/probes/sse-resume/output/`. It needs only Node.

Timings come from a shared loaded machine (the load average at the start of the quoted run is on line 59 of the output); a rerun is accepted within 300 ms of a quoted delay. Request counts, connection counts and id sequences are compared exactly.

The servers the run starts are child processes whose pid and start time are recorded at spawn, and they are stopped only through that record.

## Links

- Record 0009, sessions
- `DECISIONS.md`, section "The web interface follows a job by its id and holds no session of its own"
