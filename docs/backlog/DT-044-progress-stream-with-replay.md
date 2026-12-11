---
id: DT-044
title: Stream job progress with replay from the last event
status: proposed
priority: P1
size: M
risk: high
epic: EP-02
depends_on: [DT-040, DT-005, DT-094]
owns: [docs/contracts/job-events.md, apps/api/src/progress/**, docs/decisions/DT-044.md, docs/prompts/DT-044.md]
must_not_touch: [apps/api/src/jobs/**]
---
## Goal

A person watching a translation sees it advance as it happens, and a dropped connection, a page reload or a restart of the API loses no step and shows none twice.

## Context

The brief asks for "clear feedback while a translation is in flight" and announces that containers are killed and restarted during a run. A progress stream that lives in the memory of one process fails that test.

ADR 0007 (DT-005) chooses Server-Sent Events over a durable event log, with the status resource as the source of truth, against polling alone and WebSocket. Its run in `tools/probes/sse-resume/` is the reference for the reconnect behaviour tested here.

The events are the `job_events` rows defined by DT-020 and written by the worker (DT-024) for progress and by the job transition function (DT-020 A3) for every state change, in the transaction that changes the state. A job that reaches a terminal state on any path therefore has a terminal event row, and this ticket never synthesises one. Each row has a per-job sequence number. This ticket is the reader of those rows: `GET /jobs/:id/events` sends each row as one event whose id is the sequence number. A client that reconnects sends `Last-Event-ID`, and the stream continues after that number from the database.

The stream is a view. A client that cannot hold a stream polls `GET /jobs/:id` (DT-040) and sees the same state.

The module is registered through the generated barrel as `apps/api/src/progress/progress.module.ts`.

## Acceptance

A1. When `GET /jobs/:id/events` is opened on the API as it ships, on the Fastify adapter, the system shall send every `job_events` row of that job in sequence order, with the sequence number as the event id and the payload a client can describe without another request (state, units done and total, stage, and for an event of the improvement stage the number of flagged blocks and how many are handled, as DT-080 A6 writes them). → test: apps/api/src/progress/stream.int.spec.ts::the stream delivers the stored events in order with their sequence numbers; and `node tools/docs/contracts.mjs --check` exits 0 with the boundary `job-events` present, from this ticket's fragment `docs/contracts/job-events.md` (the format of DT-094 A4), whose conformance test is this one

A2. When a client reconnects with `Last-Event-ID: n`, the system shall send every event with a sequence number above n once, and the events received across both connections shall equal the stored rows with no gap and no duplicate. → test: apps/api/src/progress/replay.int.spec.ts::a connection dropped mid-job resumes with no gap and no duplicate

A3. When the API process is restarted during a job, the system shall resume the stream for a reconnecting client from the database, and the state shown by the stream's last event shall equal the state of the status resource. → test: apps/api/src/progress/restart.int.spec.ts::after an API restart the stream continues and agrees with the status resource

A4. When the job reaches a terminal state (`succeeded`, `failed` or `cancelled`) through the transition function, the system shall send the event that function stored as the one terminal event and close the stream; when a client connects after that, the system shall send the terminal event at once and close. → test: apps/api/src/progress/terminal.int.spec.ts::a job moved to each terminal state by the transition function closes the stream, and a late client gets the terminal event immediately

A5. If the caller is not the job's account, is blocked or is not signed in, then the system shall refuse the stream with the same answers as the job routes (404 or 401) before any event is sent. → test: apps/api/src/progress/authorization.int.spec.ts::another account cannot open the stream

A6. While a stream is open, the system shall send a heartbeat comment at the configured interval, and if a client does not read and its buffer passes the configured bound, then the system shall close that connection and free its resources. → test: apps/api/src/progress/slow-client.int.spec.ts::a client that stops reading is disconnected at the bound

A7. When the API process receives SIGTERM while a client holds a stream open and a request that takes 5 seconds is in flight, the system shall complete every open stream in its `BeforeApplicationShutdown` hook, let the request end with 200, and exit within 6 seconds of the signal, with `forceCloseConnections` left off. → test: apps/api/src/progress/shutdown.int.spec.ts::with an open stream and a 5 second request in flight, SIGTERM ends the stream, the request answers 200 and the process exits in under 6 seconds

## Test plan

Integration tests run on Jest (ADR 0014) and start the API as it ships, on the Fastify adapter (ADR 0001), against a real PostgreSQL. The run in `tools/probes/http-adapter/depth/` showed resume, disconnect detection and 200 clients working on that adapter, and showed that a process with an open stream never exits on SIGTERM unless the streams are completed in the shutdown hook, while `forceCloseConnections` cuts the request in flight (A7); a test that passes only against a bare Node server does not count. Events are inserted by the test through the append function of DT-020, at controlled moments, so no worker is needed. The client is a raw HTTP client that parses the event stream, because a browser client hides reconnects.

A2 drops the socket after a random number of events in 50 runs and compares the union of received ids with the rows.

A3 stops the API process, appends events while it is down, starts it and reconnects with the last id seen.

A1, A2 and A3 together are the reader test for `job_events` as a durable record.

Mutation for A2: ignore the `Last-Event-ID` header and start from the first row; the replay test goes red on duplicates.

Mutation for A2, second: deliver from an in-memory listener only, without reading rows after n; the replay test goes red on a gap.

Mutation for A3: keep the last sent position in process memory; the restart test goes red.

A4 moves the job with the transition function of DT-020 and inserts no terminal event itself, once per terminal state, so a path that changes the state without an event leaves the stream open and fails the test at its deadline.

Mutation for A4: close the stream on a state read from the status resource without waiting for the event row; the terminal test goes red on a stream that closed with no terminal event sent.

Mutation for A5: skip the account check on the stream route; the authorization test goes red.

Mutation for A6: remove the buffer bound; the slow client test goes red on memory held for the connection.

A7 starts the API as a child process, records its pid and start time, and signals only that pid. Mutation for A7: remove the shutdown hook; the process does not exit and the test goes red at 6 seconds. Second mutation: remove the hook and switch `forceCloseConnections` on; the process exits and the test goes red on the request, which is cut before its answer.

## Must not

Hold progress in process memory as the only copy. Send an event that was not first stored as a row. Put document text into an event. Let the stream answer a job the status resource would refuse. Switch `forceCloseConnections` on to make the process exit.

## Out of scope

Writing events (DT-024 and the PDF handlers DT-039 and DT-065). The whole-stack kill run that reconnects to this stream (DT-073). The progress view in the browser and its fallback to polling (DT-041). Notifying across API instances: with one API container a poll of new rows is enough.

## Open questions

- How the stream learns of a new row. Default: a short polling interval on the table per open stream, configuration, with a database notification as a later optimisation.
- The browser's event source sends no custom headers. Default: the stream is authorized by the session cookie, and the MCP door does not use it.
- Heartbeat interval and buffer bound. Default: 15 seconds and 1 MiB.
