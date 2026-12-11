---
id: DT-059
title: Run PDF engine jobs as recorded child processes with a deadline
status: proposed
priority: P0
size: M
risk: high
epic: EP-03
depends_on: [DT-017, DT-030, DT-057, DT-094]
owns: [docs/contracts/run-protocol.md, packages/pdf/src/runner/**, services/pdf-engine/supervisor/**, packages/db/prisma/schema/runs.prisma, packages/db/prisma/migrations/*_runs/**, apps/worker/src/pdf-runner/**, tools/e2e/pdf-runner/**, docs/decisions/DT-059.md, docs/prompts/DT-059.md]
must_not_touch: [.gitmodules]
---
## Goal

One PDF translation is one child process inside the engine service, started with a deadline, written down before it counts as started, stopped only by what was written down, and judged by the file it left and never by its exit code.

## Context

The engine service of DT-030 stays up. A small supervisor inside it accepts a run request on the internal network and starts the engine as a child process. A child is never unrecorded. The worker first commits a row in the `runs` table (service, run id, a random token, job or upload id, the queue item id and the retry count of the attempt that requests the run, state `requested`), and only then sends the spawn request with that token. The supervisor hands the token to the child in its environment, keeps the child's handle under the token, and answers with the pid and start time, which the worker stores on the row as it moves to `running`. A worker that dies between the spawn and that second write leaves a `requested` row, and the supervisor can still be asked about its token. The same table and the same rule serve the parser sandbox (DT-054) and the transcript fetch (DT-032).

The supervisor takes the command it runs from the configuration of the service it is built into and knows nothing about PDF, so the parser sandbox (DT-054) and the transcript fetch service (DT-032) build the same supervisor into their images and use the same `runs` table and the same reap function without an edit to them. The active attempt of an item is answered by the item reader of DT-057 A3.

A process is stopped only by its record: the supervisor is asked to end the run with a given token, and it kills the child it started under that token only when that child's pid still has the start time it recorded at spawn. The supervisor is the child's parent and holds its handle, so no process is searched for. When the worker dies, the child may live on, and the engine service stays up, so nothing but our own reaping ends it. Reaping keys on the attempt. A run is an orphan when the attempt recorded on its row is no longer the active attempt of its queue item: the item is gone, finished, waiting for a retry, or active at another retry count. That is true for the run of a killed worker as soon as its item is delivered again, and it stays true while the new delivery is alive, which a test on "is the item held" would miss. The reap function ends every orphan by its token and runs at three moments: in a start-up hook of the worker (`apps/worker/src/pdf-runner/startup.ts`, discovered by the generated barrel), then at the run reaper interval of the deadlines module, and inside the runner before it sends a spawn request, for the runs of that item. The third is what lets a job that comes back after a kill start its run at once, without waiting for a period. A run whose recorded attempt is the item's active attempt is left alone, whichever worker holds it. When the service container itself restarts, its children die with it, and the supervisor clears its work directory at start.

The row changes a handler makes (the `requested` row before the spawn request, then `running`, then the result) go through `fencedWrite` of DT-021 with the handler's `HeldAttempt`, so a worker that no longer holds the item cannot mark a run. The reap function and the deadline of a run act for an attempt that is gone and hold no item, so they are outside the fence, and their guard is the token and the recorded attempt: each closes a row with one conditional update on the token and the state it read (the exception is listed in DT-057).

The stand-in engine binary of this ticket, which the integration tests of DT-038, DT-039 and DT-065 use in CI, calls the translator command as the real engine does and ends a command that outlasts the translator timeout of the deadlines module, with the behaviour record 0023 states for the real engine (DT-014 A8). A bridge that answers too late therefore fails in CI and not only in the nightly run.

The engine exits with code 0 on every failure tried (empty file, a file that is no PDF, a truncated file, a file with a user password), so the runner defines success itself. Runs pass `--ignore-cache`: the engine's own cache lives in the container and would hide requests from the bridge (ADR 0023).

A PDF run is long. Its wall-clock deadline is a function of the page count in the deadlines module (a start-up allowance plus a per-page allowance, refused above the page cap), and the relations between it, the `pdf-run` handler deadline and the liveness settings are checked once at start-up by DT-057 A6. This ticket makes no comparison of its own.

## Acceptance

A1. When a run is requested, the system shall commit a `runs` row with a random token in the state `requested` before the spawn request is sent, the supervisor shall refuse a spawn request without a token and pass the token to the child it starts, and the pid and start time shall be stored on that row when the supervisor answers, so that at no moment a child exists whose token has no committed row. → test: packages/pdf/src/runner/record.int.spec.ts::a worker killed at every step between the row and the answer leaves a row for every child; and `node tools/docs/contracts.mjs --check` exits 0 with the boundary `run-protocol` present, from this ticket's fragment `docs/contracts/run-protocol.md` (the format of DT-094 A4), whose conformance test is this one

A2. When a child has not finished at the wall-clock deadline read from the deadlines module, or the abort signal the caller passed with the run request is raised, the system shall end it through its token, killing only if the pid the supervisor holds for that token still has the recorded start time, mark the run as timed out, or as aborted for the signal, and free the slot, and if the pid now belongs to another process, then the system shall kill nothing and mark the run as lost. → test: packages/pdf/src/runner/deadline.int.spec.ts::a hung child is killed by its record at the deadline and at once when the caller's signal is raised, and a reused pid is left alone

A3. The system shall record on every `runs` row the queue item id and the retry count of the attempt that requested the run, and at worker start, at the run reaper interval and before a spawn request for the same item it shall ask the supervisor to end, by token, every run left `requested` or `running` whose recorded attempt is not the active attempt of its item, even while another delivery of that item is live, mark each row with a conditional update, clear the work directories of those runs and free their slots, and a run whose recorded attempt is the item's active attempt shall be left alone. → test: apps/worker/src/pdf-runner/reap.int.spec.ts::after only the worker is killed and a new one started, the old child is gone and exactly one child exists for the new attempt, and a run of the active attempt survives every reap

A4. When a child exits, the system shall report success only if the output file exists, opens as a PDF and has the same page count as the input, and shall otherwise report `pdf_engine_failed` or the specific code for an empty file, a file that is no PDF, a truncated file and a file with a user password. → test: packages/pdf/src/runner/verify.int.spec.ts::exit code 0 with a missing or unreadable output is a failure with its own code

A5. While the configured number of runs is in progress, the system shall start no further child, and the number of engine children alive at once shall stay at or below that number. → test: packages/pdf/src/runner/slots.int.spec.ts::four requested runs with two slots never exceed two children

A6. The system shall expose one reader that lists runs by state with service, job or upload id, pid, start time and age, and after a worker restart it shall return the rows that were written before the restart. → test: packages/pdf/src/runner/runs-reader.int.spec.ts::the reader returns a run left running by the previous process

A7. When only the worker container is killed with `docker compose kill worker` during a run, the engine service staying up, and the worker is started again, the system shall end the child of the earlier attempt, start exactly one child for the new attempt and finish the run, with at most one child alive at every sample; and when the whole stack is killed and started again, it shall leave no child of the earlier run, no `runs` row of that run left `requested` or `running` and an empty work directory. → command: `tools/e2e/pdf-runner/kill.sh` exits 0 and prints `worker-only: old_child=gone new_attempt_children=1 max_children=1 result=verified` and `stack: children=0 open_rows=0 work_files=0`

A8. The system shall provide a stand-in engine binary for tests that calls the configured translator command for each string of a fixture, concurrently, with the run token in the command's environment, and ends a command that outlasts the translator timeout of the deadlines module as record 0023 states the real engine does. → test: packages/pdf/src/runner/stand-in.int.spec.ts::the stand-in passes the token, sends its strings concurrently and ends a translator command at the translator timeout

## Test plan

Unit tests cover request construction and result classification. Integration tests run the supervisor with a stand-in engine binary that can hang, exit 0 with no output, or write a broken file, so the deadline and verification paths run without the real engine. `tools/e2e/pdf-runner/kill.sh` runs against the real service and reads the process list with `docker compose top pdf-engine`.

A6 is the reader test for the `runs` table as a durable record. The on-call view of DT-063 lists runs left running through this reader. A4 is the reader of what the engine wrote: the output file is the durable result of a run, and the verification step describes it.

A1 kills the worker at three points: after the `requested` row and before the request, after the supervisor started the child and before its answer arrived, and after the answer and before the row moved to `running`. In each case the row exists, and the reap of A3 ends the child by its token and frees the slot. A restarted job can therefore start its run at once, without waiting for an earlier child's deadline.

A3 kills only the worker process, by the pid and start time the test recorded at spawn; the supervisor and its child stay up. A new worker is started. At its start the item is still active at the old attempt, so the start-up reap leaves the run alone. After the expiry the item is delivered at the next retry count, and the runner's reap before its spawn request ends the old child. The test asserts, through the supervisor's list of children by token: the old token has no child, exactly one child exists and carries the new token, and the old row is closed. A second case keeps the new handler from spawning and asserts that the periodic reap alone ends the old child within one reaper interval. A third: with two workers, a restart of one leaves the run of the other alive at every reap, because its attempt is the active one. A token the supervisor does not know (the request never arrived) is marked as never started and nothing is killed.

A7's worker-only run is the same property on the compose stack with the real engine image: the script kills the worker by compose service name, reads the children per token from the supervisor and samples the count until the run is verified.

Mutation for A1: send the spawn request before the row is committed; the record test goes red on the kill between the two, with a child whose token has no row.

Mutation for A3: replace the attempt condition by "the item is not held by a live delivery"; the worker-only case goes red, because the new delivery holds the item, the old child keeps the only slot and no child exists for the new attempt. The worker-only run of A7 goes red on the same patch.

Mutation for A3, second guard: reap only rows in `running`; the reap test goes red with a child left alive under a `requested` row and the slot taken. Third guard: reap every open run whatever its attempt; the two-worker case goes red with a live run killed. Fourth guard: remove the periodic reap; the second case goes red with the old child alive after the interval.

Mutation for A8: let the stand-in wait for the translator command without a limit; the stand-in test goes red. With that patch the turn-count mutation of DT-038 A6 would stay green, which is the reason this line exists.

Mutation for A2: kill by pid without comparing the start time; the reused pid case goes red. Second mutation: ignore the caller's signal; the child lives to its deadline and the abort case goes red on the time. The signal is the one the worker runtime raises at the handler deadline or when the job is terminal (DT-057 A3, A5).

Mutation for A3, fifth guard: remove the reap before the spawn request; the first case goes red on its time bound, because the new run waits for the periodic reap.

Mutation for A4: accept exit code 0 as success; the verification test goes red on the missing output case.

Mutation for A5: remove the slot counter; the slots test observes more children than slots.

## Must not

Find a process to stop by name, command line, process tree or any search: the token of the run's row, with the pid and start time the supervisor recorded for it, is the only handle, and a record that is missing or does not match means stop and report. Send a spawn request before the row is committed. Treat the engine's exit code as a result. Start a container per run or reach the Docker socket. Let the supervisor accept a request from outside the internal network.

## Out of scope

The service image, its flags and its network (DT-030). The translator endpoint (DT-038). The PDF adapter and the job handler (DT-039). The kill and restart of a whole PDF job with its ledger assertions (DT-065). Runs inside the parser sandbox, which reuse this table and rule (DT-054).

## Open questions

- Wall-clock deadline per run. Default: the function of the page count in the deadlines module (DT-095): 360 seconds of start-up allowance plus 15 seconds per page, so 405 seconds for 3 pages, 56 minutes for 200 and 106 minutes for the page cap of 400, refused above the cap. The probe took about 90 seconds for nine pages on a loaded machine, about 10 seconds a page; the measurements of DT-061 for 200 and 400 pages replace the per-page allowance.
- Number of concurrent runs. Default: 1 per engine service, because one run can take the whole memory limit; a measured peak well under the limit would raise it.
- What "the active attempt of an item" reads. Default: the state and retry count of the queue's row for the item, through the item reader of DT-057 A3; no second definition exists.
