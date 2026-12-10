---
id: DT-073
title: Prove a whole-stack kill with stream replay and nothing left behind
status: proposed
priority: P0
size: S
risk: high
epic: EP-02
depends_on: [DT-044, DT-047]
owns: [tools/e2e/skeleton-stack/**, docs/decisions/DT-073.md, docs/prompts/DT-073.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

The brief's own test is run as a script: every container is killed in the middle of a translation and started again, the job finishes complete, a client that was watching the progress misses no event, and nothing of the earlier run is left running.

## Context

The brief: "Restart the stack mid-translation and watch what happens." DT-047 kills the worker alone. This ticket kills everything at once, which adds three things a worker kill cannot show: the database and the queue come back with the job, the API comes back with the event stream, and the long-lived services (the engine, and later the PDF engine and the parser sandbox) hold no child process of the run that was interrupted.

The script reuses the fixture, the stand-in engine and the helper functions of DT-047 and adds a stream client that records event ids. It adds no product code.

## Acceptance

A1. When the whole stack is stopped with `docker compose kill` during a Markdown job and started again, the system shall finish the job as `succeeded` within the overall deadline with a complete, well-formed output, zero engine requests after the restart for units settled before the kill, and at most one reserved and settled pair with a success status per unit. → command: `tools/e2e/skeleton-stack/run.sh kill-stack` exits 0 and prints the count of units settled before the kill and the count of engine requests repeated after it, which is 0

A2. When a client reconnects to the event stream after the restart with the last event id it saw, the system shall send every later event once, with no gap in the ids, the last event shall be the terminal event with the state `succeeded`, equal to the state of the status resource, and the server shall close the stream after it. → command: `tools/e2e/skeleton-stack/run.sh kill-stack` prints the event ids received across both connections with no gap and no duplicate and `last_event_state=succeeded stream_closed_by_server=1`, and `tools/e2e/skeleton-stack/run.sh mutation-check` exits 0 only when a patch that starts the stream from the newest row on reconnect makes the run fail

A3. When the stack has started again and the job has ended, the system shall have no child process of the earlier run in any service, no `runs` row in the state `requested` or `running`, empty work directories in the services that run child processes, no queue item in the active state and, once the upload receive lease has lapsed and one reaper pass has run, no upload row outside a terminal state. → command: `tools/e2e/skeleton-stack/run.sh kill-stack` ends with its `leftovers` check, which lists the processes of every service with `docker compose top`, polls the upload rows for the lease plus one reaper interval read from the deadlines module, and prints five zero counts

## Test plan

The kill is placed after a set number of units are settled, read from the status resource. The stream client is a small script in this folder that writes each event id and payload to a file, so the two connections can be compared with the `job_events` rows read through the stream itself after the job ended.

Every wait has a deadline and names the step that passed it. Containers are stopped through compose by service name; the script searches for no process and kills none itself.

`tools/e2e/skeleton-stack/ci.sh` runs the kill-stack run with the engine stand-in and is picked up by the `e2e` workflow of DT-047 without an edit to the workflow.

Asserted case inside A3: the check is run a second time after a kill placed while a child process exists in a service that has one, once DT-059 and DT-054 have landed; before that the services have no child processes and the output says which services were inspected.

Mutation for A1: use the ledger patch of DT-047 in the temporary copy; the kill-stack run goes red on a repeated engine request.

Mutation for A2: the stream patch named in the line itself.

Mutation for A3: patch the start-up hook that reaps earlier runs to do nothing; the leftovers check goes red once a service with child processes is in the stack.

## Must not

Change product code or tests under `apps/` or `packages/`. Pass by retrying the whole script. Sleep for a fixed time in place of polling a state. Stop or kill anything except through compose service names.

## Out of scope

The worker-only kill and the graceful stop (DT-047). PDF jobs (DT-065). Recovery of uploads in quarantine (DT-067 has its own kill script and this check only counts what it left).

## Open questions

- Whether the kill-stack run also runs with the real engine. Default: once a night, next to the nightly runs of DT-047; it would move to every push only if the engine image build drops under a minute.
