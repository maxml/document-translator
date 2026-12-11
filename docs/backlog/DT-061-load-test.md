---
id: DT-061
title: Measure latency and capacity with an open-model load test
status: proposed
priority: P0
size: M
risk: low
epic: EP-07
depends_on: [DT-013, DT-040, DT-065]
owns: [tools/load/**, docs/evidence/load/**, packages/config/src/slices/deadlines.ts, packages/config/src/deadlines/table.spec.ts, packages/config/src/slices/pdf.ts, docs/decisions/DT-061.md, docs/prompts/DT-061.md]
must_not_touch: [apps/**, packages/queue/**, packages/db/**]
---
## Goal

The repository holds a load test that anyone can rerun, and from it the measured p95 latency, the behaviour of two users next to one 200-page document, and the memory the engines need.

## Context

The brief: "Concurrency: two users and one 200-page document arriving at the same time", "your measured cost per document and p95 latency", and "How do you make it fast? What did you measure before and after?".

The load tool and the load model are chosen in ADR 0022. For an upload service, where arrivals do not wait for earlier requests to finish, the run uses an open model with a constant arrival rate. A closed model slows its own arrival rate when the server stalls and reports a p95 that hides the stall. An open model can overrun the generator instead, so every run also reports dropped iterations and failures.

Two numbers from this ticket feed configuration elsewhere: the memory limit of the PDF engine service in its compose fragment (DT-030), and the page cap (DT-054, with its behaviour on both sides of the cap proved in DT-065). A third feeds the deadlines module (DT-095): the time a 200-page and a 400-page PDF take in one engine run, from which the run deadline and the job deadlines are set. This ticket measures, records and writes the values in itself. It takes over the base values of `packages/config/src/slices/deadlines.ts` with their table test `packages/config/src/deadlines/table.spec.ts` from DT-095, and the default memory limit in `packages/config/src/slices/pdf.ts` from DT-030 (the takeover rule of the backlog README). It changes values only: the rules, the relations, the page ceiling of 400 and the 2-hour maximum deadline of a text job stay as their tickets wrote them, the text file ceiling is set to what the measured time per unit fits under that maximum, the text size limit in the seed of the Free plan (DT-078) is set to the same number in the same change, and `assertDeadlines` must still pass.

A PDF goes through the engine once, with the improvement of flagged blocks inside the bridge calls (DT-039), so one run is what the latency and the memory figures describe. The only timing known before this ticket is from `tools/probes/pdf-engine/`: about 90 seconds for nine pages on a loaded machine, which is indicative and is not a published number.

Accounts and plan. The free plan lets an account have 2 translations in flight (DT-078 A7), and a load run from one free account would measure refusals. Every scenario therefore states its accounts and their plan in the scenario file, and `tools/load/seed.mjs` creates them before the run through the `seedPlan` helper of the plans package: a plan named `load` with the limit of translations in flight the scenario states and the shipped size and page limits, and the accounts on it. `small-stream` uses a pool of accounts on that plan. `large-plus-small` uses two accounts on it, the two users of the brief: the first submits the 200-page PDF and small documents, the second small documents. Each summary records the plan, its limit, the number of accounts and the count of `translations_at_once_limit` refusals, which is zero in every latency scenario, so a refusal can never be counted as a fast answer. One scenario, `free-plan-limit`, runs the same stream from one account on the `free` plan and shows the limit doing its work.

The bound that the small documents must meet is a target written down before anything is measured: a user who brings a two-page file should not wait longer than a stated number of seconds because someone else brought a book. A bound adjusted after the run to whatever the run produced would prove nothing, so the scenario file carries the bound with the commit that introduced it, and a run compares against it.

## Acceptance

A1. The system shall run the scenario with a constant arrival rate that does not depend on how fast the server answers, so that the number of requests started in a run equals the rate times the duration minus the dropped iterations whether the server is fast or stalled, and the summary of every run shall state the arrival rate, the dropped iterations, the failed requests, the plan of its accounts with its limit of translations in flight and the count of `translations_at_once_limit` refusals next to each percentile; a latency scenario with a refusal shall be marked not publishable, and the `free-plan-limit` scenario shall show one account on the free plan with never more than 2 jobs in flight and every further submission refused with that code. → command: `tools/load/run.sh small-stream --stall-check` exits 0 after a run against a stand-in that stalls for 10 seconds starts the same number of requests as a run against one that does not, with zero limit refusals in both, and `tools/load/run.sh free-plan-limit` exits 0 with a peak of 2 jobs in flight and a refusal count above zero

A2. While one 200-page PDF is being translated, the system shall keep the p95 time to completion of small documents arriving from two users, two accounts on the seeded `load` plan of which one also owns the PDF, under the bound that the scenario file held before the first run was made, and the run shall be made twice, with worker concurrency 1 and with the chosen value, and both results recorded as the before and after pair with the same bound. → command: `tools/load/run.sh large-plus-small --concurrency 1` and `tools/load/run.sh large-plus-small` both write a summary, the second meets the bound, and `tools/load/run.sh bound-check` exits 0 when the commit that last changed the bound is older than the oldest summary under `docs/evidence/load/`

A3. When the translation engine container is restarted in the middle of a run, the system shall finish every job that was in flight or fail it with a specific code, and the summary shall report tail latency and peak memory of the engine for the run. → command: `tools/load/run.sh engine-restart` exits 0 with zero jobs left in a non-terminal state

A4. The system shall measure the peak memory of the PDF engine service after a restart of that service before each run, for 3, 50, 200 and 400 pages, together with the wall-clock time of each run, and shall record the value from which the compose memory limit is set, the per-page allowance that follows from the times with the run and job deadlines the rules of the deadlines module then give, and the number of writes refused with `stale_attempt` in each run; in the same conditions it shall measure `prepare` of a text file of the text file ceiling (170 kB as shipped, DT-095), its total time, the number of units it wrote, the duration of its slowest batch and the number of `fenced_write_timeout` and `connection_wait_timeout` results, shall compare the total with the `prepare` handler deadline the deadlines module gives for that size and fail the run when the total is above it, and shall record the per-row allowance, the bytes per unit and the time per unit of the job that follow; and the measured values (the memory limit, the per-page allowance, the per-row allowance, the bytes per unit and the allowance per unit), with the text file ceiling set to the largest round size whose job deadline fits under the maximum deadline of a text job at the measured allowance per unit, shall be written into the two configuration files this ticket takes over, with the table test updated to them and each value's source run named beside it. → command: `pnpm nx test config` passes on the updated table and relations, `node tools/load/applied.mjs docs/evidence/load/<run>` exits 0 after finding each of the five shipped values and the text file ceiling equal to the proposed value of the run, and `tools/load/run.sh pdf-memory` writes `docs/evidence/load/<run>/pdf-memory.json` with one peak and one duration per page count, the proposed limit, the proposed per-page allowance with the deadlines derived from it, and `stale_attempt_refusals` per run, and `docs/evidence/load/<run>/prepare.json` with the total time, the `prepare` handler deadline for that size read from the module, the unit count, the slowest batch, both timeout counts and the proposed per-row allowance and bytes per unit, the total being under the deadline and the slowest batch under half the fenced transaction timeout

A5. The system shall write raw per-request and per-job rows for every run under `docs/evidence/load/`, with the machine, core count, memory, load average at start and end, and image digests, and a recompute command shall derive the published p95 from the rows alone. → command: `node tools/load/recompute.mjs docs/evidence/load/<run>` prints the same p95 as the run's summary and exits 0

A6. If the load average at the start of a run is above the stated threshold, then the system shall mark the run as not publishable in its summary. → test: tools/load/src/conditions.spec.ts::a run started under heavy load is marked not publishable

## Test plan

The scenarios run against the compose stack with the real translation engine and the real PDF engine. The improvement stage uses the fake provider by default, so a load run costs nothing; one run with the real provider is made by hand for the DECISIONS numbers and is labelled as such.

Job completion time is measured from the accepted `POST /jobs` to the terminal state read from the status resource, so the p95 reflects what a user waits for.

A5 is the reader test for the raw rows as a durable record: DT-071 takes the DECISIONS numbers from the summaries and DT-099 recomputes them.

Mutation for A1: switch the executor to a closed model with the same script; the stall check goes red because the stalled run starts fewer requests. Second mutation: seed the accounts of `small-stream` on the `free` plan; the run is marked not publishable on its refusal count and the command goes red. Third mutation: count a refused submission as a completed job; `free-plan-limit` goes red on a peak above 2.

Mutation for A4: give `prepare` a fixed deadline of 1 second in a temporary copy of the module; the run goes red on a total above the deadline, since no `prepare` of that file ends in a second. Second mutation: leave one shipped value as it was after the run; the applied check goes red and names it.

Mutation for A2: raise the bound in the scenario file after a run exists; the bound check goes red.

Mutation for A3: remove the engine restart step's wait for terminal states; the run reports jobs left open and goes red.

Mutation for A5: delete one raw file; the recompute command exits non-zero.

## Out of scope

Tuning the service to reach a target. A distributed load generator. Load against a deployed environment. Cost per document (DT-064). Changing the page cap or the page ceiling (DT-054, DT-095), a rule or a relation of the deadlines module, or the compose fragment of the PDF engine, which reads its limit from the configuration this ticket updates.

## Open questions

- The bound for small documents in A2. Default: p95 under 60 seconds for a two-page Markdown file while the large document runs, written into the scenario file before the first run. If the chosen concurrency misses it, the miss is published as measured and the bound stays; a new bound needs a new stated reason and a new before and after pair.
- The 200-page document. Default: a document generated by a script in this folder from text, tables and figures written for this repository, so the repository carries no large binary and redistributes nothing.
- A 400-page run. Default: one recorded run here for latency and memory (A4); what the service does with such a file is fixed by the page cap and proved in DT-065.
- What a restart adds to a large PDF. Default: one extra run of `large-plus-small` with one kill of the worker during the 200-page job, reported next to the undisturbed run, because a restart repeats the engine's layout work from the start. It is reported and has no bound of its own.
