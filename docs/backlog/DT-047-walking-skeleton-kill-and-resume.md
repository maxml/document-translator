---
id: DT-047
title: Prove the walking skeleton by killing the worker mid-job and resuming without paying twice
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-024, DT-040, DT-074]
owns: [tools/e2e/skeleton/**, .github/workflows/e2e.yml, docs/decisions/DT-047.md, docs/prompts/DT-047.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

One script shows the thin path working on the compose stack: a Markdown file goes in through the API the web interface uses, the worker is killed in the middle, and after it starts again the translation finishes complete, with no finished unit sent to the engine twice.

## Context

The brief states the test in advance: "during review we kill and restart your containers mid-translation. Nothing should hang forever, and nothing should be silently lost or corrupted." It also asks that a retried unit of work does not double-bill.

Each part has its own tests: the ledger (DT-018), the queue and the worker runtime (DT-021, DT-057), the memo (DT-029), the stage (DT-024) and the API (DT-040). This ticket adds no product code. It proves that the parts hold together across real container kills, which no test inside one process can show.

DECISIONS.md, "Memoized requests, no translation memory": engine requests are memoized. The benefit of the memo and the ledger is measured here as a count: units settled before the kill are not sent to the engine again.

The script drives the REST API with a session cookie, the same door the browser uses, and polls the status resource. It does not use the event stream, so it can run as soon as the stage and the API exist. The whole-stack kill with stream replay is DT-073, and the browser run of the same scenario is in DT-041.

The engine is the stand-in container of DT-074 on every push. The stand-in can hold a request open on command, which is how the script places a kill inside an engine call.

The script proves itself with mutations that are patch files in this folder. A patch is applied to a temporary copy of the repository, the stack is built from the copy, and the run must fail. The product carries no switch that weakens a guard.

## Acceptance

A1. When `docker compose kill worker` is run after some units of a Markdown job are settled and the worker is started again, the system shall finish the job as `succeeded` within the overall deadline with a complete, well-formed output, and shall make zero engine requests after the restart for units that were settled before the kill. → command: `tools/e2e/skeleton/run.sh kill-worker` exits 0 and prints the count of units settled before the kill and the count of engine requests repeated after it, which is 0

A2. When the worker is killed while an engine call for a unit is in flight, the system shall send that unit again as a new attempt after the restart, finish the job as `succeeded`, and leave in the ledger the abandoned attempt as reserved only plus exactly one reserved and settled pair for that unit. → command: `tools/e2e/skeleton/run.sh kill-mid-call` exits 0 and prints the ledger rows of the interrupted unit

A3. When the worker is killed and started five times during one job, with no handler failure in between, the system shall still finish the job as `succeeded`, so that restarts do not use up the failure attempts of a unit. → command: `tools/e2e/skeleton/run.sh kill-five-times` exits 0 and prints the delivery count and the failure count of every unit, the second being 0

A4. When the worker is stopped with `docker compose stop worker` during the job, the system shall finish or release the unit it holds inside the stop grace period, and after a start the next unit shall begin without waiting for a queue expiry. → command: `tools/e2e/skeleton/run.sh graceful-stop` exits 0 and prints the seconds between start and the next settled unit, under the stated bound

A5. If the settled-success lookup before the engine call is removed by a patch in `tools/e2e/skeleton/mutations/`, then the system shall fail the kill-worker run on a repeated engine request, and if the resend of an interrupted engine call is removed by a second patch, then it shall fail the kill-mid-call run on the deadline. → command: `tools/e2e/skeleton/run.sh mutation-check` exits 0 only when both patched runs fail

A6. When a run ends, the system shall have no child process of an earlier run in any service, no `runs` row in the state `requested` or `running`, no queue item in the active state and no unit outside a terminal state. → command: each run of `tools/e2e/skeleton/run.sh` ends with its `leftovers` check, which prints four zero counts

A7. When a commit is pushed, the system shall run the kill-worker, kill-mid-call, kill-five-times and graceful-stop runs with the engine stand-in, and once a night the same runs with the real engine. → command: the `e2e` workflow run on this ticket's commit is green and its log shows the four runs

## Test plan

The script starts the stack from a clean state with the compose override of DT-074, registers an account, uploads a Markdown fixture large enough to give at least 20 units, submits a job with an idempotency key, and polls the status resource until a set number of units are settled before it kills. Containers are stopped through compose by service name; the script does not search for processes.

Engine requests are counted from the stand-in's request log in the push run and from the ledger in the nightly run. The output is compared with the expected translation of the fixture from the stand-in, block by block, and parsed as Markdown.

Every wait has a deadline, and the script fails with the name of the step that passed it, so "nothing hangs forever" is itself asserted.

The ledger and the units are read only through the reader of DT-018 and the status route of DT-040. The `leftovers` check of A6 reads the `runs` rows through the on-call route of DT-063 when it exists and through the reader of DT-059 before that; while neither ticket has landed the count of rows is zero because the table is absent, and the check says so in its output.

The workflow runs every `tools/e2e/*/ci.sh` it finds, so a later ticket adds its run by adding a file and edits no workflow.

Mutation for A1 and A2: these are the two patches A5 runs. A5 is run by hand and before submission, since it builds the stack twice.

Mutation for A3: patch the completion path to count a re-delivery as a failure; the kill-five-times run goes red with a dead unit.

Mutation for A4: patch the worker to ignore the stop signal; the graceful-stop run goes red on the wait for the expiry.

## Must not

Change product code or tests under `apps/` or `packages/`. Pass by retrying the whole script. Sleep for a fixed time in place of polling a state. Stop containers by any means other than compose service names. Add a switch to the product that disables a guard for the sake of a test.

## Out of scope

A kill of the whole stack and stream replay (DT-073). PDF jobs (DT-065 has its own kill test). The browser run (DT-041). Load and latency (DT-061). The three product acceptance criteria, which reuse this script (DT-072).

## Open questions

- Whether the nightly run with the real engine blocks a merge. Default: it reports and does not block, because it needs the engine image and takes minutes; a week of green nightly runs would be the reason to make it blocking.
