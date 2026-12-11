---
id: DT-065
title: Recover a PDF job after a kill and bound large documents
status: proposed
priority: P0
size: M
risk: high
epic: EP-03
depends_on: [DT-039, DT-054]
owns: [tools/e2e/pdf-recovery/**, apps/worker/src/pdf/recovery/**, apps/worker/src/pdf/progress/**, docs/decisions/DT-065.md, docs/prompts/DT-065.md]
must_not_touch: [packages/pdf/src/runner/**, packages/pdf/src/bridge/**]
---
## Goal

A stack killed in the middle of a PDF job finishes that job or fails it with a specific reason, pays for nothing twice and leaves nothing running from before the kill. A long PDF is neither delivered to a second worker while the first is alive nor allowed to starve small jobs.

## Context

The brief: "we kill and restart your containers mid-translation. Nothing should hang forever, and nothing should be silently lost or corrupted." It also names "400-page PDF" under failure handling and asks about "two users and one 200-page document arriving at the same time".

The PDF engine has no checkpoints. The page-range run in `tools/probes/pdf-engine/` (ADR 0023) showed that a killed container leaves no output and nothing to resume, that three merged ranges take about twice the time of the whole file, and that the engine's own cache dies with its container. So a PDF is one unit of recovery: after a kill the `pdf-run` item is delivered again and the engine run restarts from the start. What makes the repeat cheap is ours: a string whose block already has an accepted text is answered from the block, a string translated before the kill is a memo hit, and a block the agent had started to improve replays its stored turns. The repeat costs the engine's layout time again and nothing paid.

A PDF run takes far longer than a unit of a Markdown job. The worker runtime of DT-057 keeps a live handler from being delivered again and does not count a kill as a failed attempt; this ticket proves both on a real PDF run. The runner of DT-059 records each run and reaps what a kill left behind; this ticket asserts that at the level of the whole job.

The page cap is the page limit the job was accepted under, read through `limitsOfJob` (DT-078 A2; 400 on the plan this version ships), checked by DT-054. This ticket fixes what happens on both sides of it.

## Acceptance

A1. When the stack is killed with `docker compose kill` during a PDF job and started again, and when only the worker is killed with `docker compose kill worker` while the engine service stays up, the system shall bring the three-page job to `succeeded` within its job deadline by restarting the engine run from the start, shall send to the translation engine no string that was settled or memoized before the kill, shall make no model request for a turn that was stored before the kill, and shall leave no engine child of the earlier attempt, no `runs` row of it left `requested` or `running` and no file in the work directory of that run, with exactly one child for the new attempt while it runs. → command: `tools/e2e/pdf-recovery/kill-restart.sh` exits 0 after comparing the ledger, the engine request log and the provider request log before and after the kill, and prints for each of the runs `stack` and `worker-only` the line `state=succeeded repeated_engine_strings=0 repeated_model_turns=0 old_children=0 new_attempt_children=1 open_rows=0 work_files=0`

A2. While a PDF run lasts three times the queue expiry, the system shall deliver its item to no second worker, and exactly one engine child shall exist for the job at every sample. → test: apps/worker/src/pdf/recovery/liveness.int.spec.ts::a run three times longer than the expiry keeps its item and one child

A3. When the stack is killed and restarted five times during one PDF job with no failure reported by a handler, the system shall still finish the job as `succeeded`, with the failure count of its `pdf-run` item at zero, on the three-page fixture. → command: `tools/e2e/pdf-recovery/kill-restart.sh --repeat 5` exits 0 and prints `failures=0 state=succeeded`

A4. While a PDF job runs, the system shall append job events that carry the stage and, as the part, the number of strings answered so far, at a bounded rate, each through `fencedWrite`, so that a handler that no longer holds its item appends none; after a restart the events shall say that the run started again, and the status resource shall show them. → test: apps/worker/src/pdf/progress/progress.int.spec.ts::stage and strings-answered events appear in the status resource, a restart is announced, and a paused handler that lost its item appends no event

A5. While two small jobs run, submitted with the 200-page fixture from one account on a plan named `recovery` that the script seeds with a limit of 3 translations in flight, the system shall complete the 200-page fixture within the job deadline the deadlines module gives for 200 pages on the reference machine, both small jobs shall finish before it, and when the stack is killed once at 75 percent of the measured time of that run and started again, the system shall still bring the 200-page job to `succeeded` within the same job deadline. → command: `tools/e2e/pdf-recovery/large.sh` exits 0 and prints the plan with its limit, the three completion times and `limit_refusals=0`, and `tools/e2e/pdf-recovery/large.sh --kill-at 75` exits 0 and prints `state=succeeded total_seconds=<n> job_deadline_seconds=7140 repeated_engine_strings=0`

A6. When a PDF with exactly the configured page cap of pages is uploaded, the system shall accept it and finish it within the job deadline stated for that size, and if a PDF has one page more than the cap, then the system shall refuse it at intake with `page_limit` and a message that names the cap, before any engine run starts. → command: `tools/e2e/pdf-recovery/page-cap.sh` exits 0 with the cap at its default of 400 and prints `at_cap=succeeded over_cap=page_limit runs_started_for_over_cap=0`

## Test plan

The scripts run against the real pinned PDF engine, the real translation engine and the fake model provider, nightly and before submission. A2 and A4 are integration tests with the stand-in engine binary of DT-059, which can be told how long to run, so they run in CI. Fixtures: a three-page report, a generated 200-page text PDF and generated PDFs of 400 and 401 pages.

The kill script stops containers through compose by service name and reads the process list with `docker compose top`. It searches for no process.

A5 submits three jobs at once, one more than an account on the free plan may have in flight (DT-078 A7), so the script seeds its own plan through the `seedPlan` helper of the plans package, puts its one account on it and prints the plan and the count of refusals. Every other script here runs one job at a time on the free plan.

A5 gives a pass or fail against the deadline. The latency numbers for the same scenario are measured and published by DT-061. A6 runs with the default cap and is the answer to the brief's 400-page case: 400 pages are processed, 401 are refused with the limit in the message.

Mutation for A1: disable the memo lookup and the settled-success lookup before the engine call in the PDF path; the kill-restart script fails on `repeated_engine_strings`.

Mutation for A1, second guard: answer a restarted run's strings without the stored block lookup and with the turn replay off; the script fails on `repeated_model_turns`.

Mutation for A1, third guard: in a patched copy, make the reap of DT-059 key on "the item is not held by a live delivery" in place of the attempt; the `worker-only` run fails with `old_children=1 new_attempt_children=0`, because the new delivery holds the item and the old child keeps the only slot. The `stack` run cannot show this, since the engine container's children die with it, so the property is asserted on the `worker-only` run alone.

Mutation for A1, fourth guard: run the engine with its own cache on; the engine request log of the first run misses strings and the comparison goes red.

The kill in A1 is made at three moments: during the engine's requests, during a model call for a flagged block, and between the spawn request and the supervisor's answer. In the `worker-only` run the earlier child survives the kill and holds the only slot; the job finishes only because the reap of DT-059 ends that child by its token once its attempt is no longer the active one, and a request the old child still sends to the bridge is refused by its token (DT-039 A8). The script reads the children per token from the supervisor.

A5's kill run is the expensive case stated honestly: the engine has no checkpoints, so a kill at 75 percent costs the layout time of the whole document again, about 1.75 times the undisturbed time in total. The job deadline for a PDF is twice the handler deadline plus an overhead (the rule of DT-095), stored on the job row for its page count (DT-054 A2), which holds one restart at any moment; a second late kill of a 200-page job can exceed it, and the reaper of DT-057 A5 then fails the job with `job_deadline_exceeded`. The printed total is the number the README quotes (DT-070 A5).

The total progress of a PDF job is not known in advance, because the engine does not say how many strings it will ask for. The events therefore carry a count and no percentage, and the web page shows the count (DT-041 A2).

Mutation for A4: append progress events with a plain transaction; the paused-handler case goes red with two interleaved counts in the status resource, and the architecture check of DT-057 A8 goes red on the same patch.

Mutation for A2: declare no deadline for the `pdf-run` handler so the liveness mechanism of DT-057 is not engaged; the liveness test goes red with a second delivery.

Mutation for A3: count a re-delivery after a kill as a failure; the repeat run goes red with the job dead.

Mutation for A5: compute the job deadline of a PDF as its run deadline, with no room for a restart; the kill run goes red on `job_deadline_seconds`, which the script reads from the job, and on the job's state whenever the undisturbed run takes more than 57 percent of its run deadline. Second mutation: restart the run with the stored-block lookup and the memo off; the kill run goes red on `repeated_engine_strings`.

Mutation for A6: check the page cap after the run is started; the page-cap script goes red on `runs_started_for_over_cap`.

## Must not

Mark a job `succeeded` with a partial PDF. Stop a process or a container found by a search. Pass by retrying the script. Raise the deadline or the cap to make a run pass. Change the runner or the bridge.

## Out of scope

The happy path and the improvement stage on PDF (DT-039). The page count read and the other intake checks (DT-054). Published latency and memory numbers (DT-061). The kill tests of the Markdown path (DT-047, DT-073).

## Open questions

- Job deadline for the 200-page and the 400-page document. Default: the rule of the deadlines module (DT-095), twice the `pdf-run` handler deadline plus 300 seconds: 7140 seconds (119 minutes) for 200 pages and 13140 seconds (219 minutes) for 400. The probe took about 90 seconds for nine pages on a loaded machine, so 200 pages are expected near half an hour, and the rule holds one restart from the start. The measurement of DT-061 replaces the per-page allowance, and the rule gives the new deadlines.
- How many restarts a large job survives inside its deadline. Default: one at any moment, by the rule above, proved by the kill at 75 percent in A5. Each restart repeats the engine's layout work, so five kills of a 200-page job may exceed the deadline; A3 therefore runs on the three-page fixture. A job that exceeds its deadline is failed by the reaper of DT-057 A5 with `job_deadline_exceeded`, so it never hangs.
