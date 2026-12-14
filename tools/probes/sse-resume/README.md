# Probe: sse-resume

Measures what the status resource does across dropped connections, what a Server-Sent Events stream with an event log would do on a drop and on a restart, and what each costs in requests and delay. Feeds record 0007.

The product polls: the job page asks `GET /jobs/:id` every 1.5 seconds (`apps/web/src/layers/features/job/model/useJobPolling.ts`). There is no event stream in the API. The stream in this probe is the probe's own stand-in (`server.mjs`), written to measure the option that was not built.

Rerun: `tools/probes/sse-resume/run.sh` (needs Node 24 only; no dependencies). The committed output of the last run is `output/run-output.txt`; the run takes about two minutes once the load average is under 20 (the script waits up to ten minutes for that). The servers are child processes: their pid and start time are recorded at spawn and they are stopped only through that record.

## What it does

- A. The polling client uses the retry formula of the web app (copied, and checked against the values in the web app's own test: 3000, 6000 and 10000 ms for 1, 2 and 10 failures). A1 destroys the connection of the first two status requests. A2 kills the server process mid-job and starts it again on its log file. Both end with the final state seen.
- B. The stream client reconnects with `Last-Event-ID`. B1 drops the connection twice. B2 kills and restarts the server process on a durable log (a JSON lines file). B3 is the mutation: the server ignores `Last-Event-ID`, the id sequence is no longer contiguous and the probe prints so. The probe does not fail on B3; it is expected to be red.
- C. Eight jobs of 3.0 to 4.3 seconds each, once followed by polling and once by a stream: requests per job and the milliseconds from the job's terminal event to the client seeing it.

## Limits of what was measured

- One job, one client, one machine; the server's producer stands in for the worker and does not run while the server process is down.
- The event log is a file, not the `job_events` table of the database.
- WebSocket was not run.
- Through a reverse proxy, with buffering or an idle timeout, a stream behaves differently; no proxy was in the path.
- Timings are from a shared machine; a rerun is accepted within 300 ms of a quoted delay. Counts and id sequences are exact.
