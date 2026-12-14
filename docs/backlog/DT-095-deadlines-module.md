---
id: DT-095
title: Hold every deadline, lease and ceiling in one module that checks the relations between them
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-001]
owns: [packages/config/src/slices/deadlines.ts, packages/config/src/deadlines/**, docs/decisions/DT-095.md, docs/prompts/DT-095.md]
must_not_touch: [apps/**, packages/queue/**, packages/db/**]
---
## Goal

Every duration, lease and ceiling of the service is one typed value in one module that exists before the first ticket needs one, and a set of values that cannot work together is refused by one function with both values named.

## Context

The brief: "Nothing should hang forever". Many tickets need a duration: the queue package for its transaction timeout, the engine adapter for its call timeout, the PDF runner for its run deadline, the plan for its page ceiling. They start in different waves, and a ticket that needs a value before the module exists would either create a file it does not own or write the number into its own code. This ticket is therefore early and depends only on the workspace.

The module is `packages/config/src/slices/deadlines.ts`. Packages take their value as an argument and read no duration from the environment. Base values are set; derived values are computed from them by the module and cannot be set. `assertDeadlines` checks every relation. It takes the list of registered queue item kinds as an argument and requires a handler deadline in the table for each; the worker and the API call it before they accept work (DT-057 A6).

Base values as shipped, in seconds unless a unit is given.

| Value | Default |
|---|---|
| Queue expiry, supervision interval, heartbeat interval | 60, 5, 15 |
| Rows per fenced transaction of a batching handler | 200 rows |
| Fenced transaction overhead allowance, allowance per row | 6, 0.02 |
| Connection wait of a fenced transaction | 4 |
| Stop grace period, run reaper interval | 30, 30 |
| Engine timeout, retries, backoff (DT-028) | 60, 1, 5 |
| Memo claim lease | 75 |
| Provider timeout, retries, backoff (DT-022) | 60, 1, 5 |
| Turn cap per block (DT-080), flagged blocks improved per unit | 6, 4 |
| PDF engine translator timeout (the engine's maximum; DT-030 A7) | 300 |
| Bridge margin | 20 |
| PDF start-up, per-page and verification allowance (the probe took about 10 a page) | 360, 15, 60 |
| Job overhead allowance | 300 |
| Page ceiling, in pages; no plan's page limit may pass it (DT-078) | 400 |
| Maximum deadline of a text or subtitle job | 7200 |
| Text file ceiling, in bytes; no plan's text or subtitle size limit may pass it (DT-078) | 170,000 bytes (170 kB) |
| Allowance per unit of a text or subtitle job | 2 |
| `prepare` allowance for parsing and splitting, and bytes of source text counted per unit when its deadline is sized | 120, 100 bytes |
| Handler deadlines of `finalize`, `inspect-upload`, `transcript-fetch`, `chat-turn` | 120, 180, 120, 300 |
| Sandbox deadline, scanner deadline | 30, 60 |
| Transcript fetch timeout, retries, backoff (DT-032) | 45, 1, 5 |
| Header deadline, body deadline, connection check (DT-055) | 10, 300, 1 |
| Upload receive lease, renew interval, reaper interval (DT-050, DT-067) | 60, 20, 30 |
| Health check interval of the service list (DT-063) | 15 |

Derived values, with the result for the shipped base values:

| Value | Rule | Result |
|---|---|---|
| Fenced transaction timeout | overhead allowance plus rows per transaction times the allowance per row | 10 |
| Engine call | timeout, which the retries share, plus the backoff | 65 |
| Model call | provider timeout times attempts, plus the backoff | 125 |
| Bridge deadline | translator timeout less the bridge margin | 280 |
| Bridge improvement budget | bridge deadline less the claim lease, less the engine call | 140 |
| Handler deadline of `unit` | claim lease, plus engine call, plus flagged blocks times turn cap times model call, plus 60 | 3200 |
| Handler deadline of `prepare` for a text or subtitle file of b bytes | the `prepare` allowance, plus one fenced transaction timeout for every batch, where the batches are b divided by the bytes per unit and by the rows per transaction, rounded up; for a PDF, whose `prepare` writes one `pdf-run` item, the allowance plus one timeout | 130 for 20,000 bytes, 210 for 170 kB, 130 for a PDF |
| PDF run deadline for p pages | start-up allowance plus p times the per-page allowance; refused above the page ceiling | 405 for 3 pages, 3360 for 200, 6360 for 400 |
| Handler deadline of `pdf-run` for p pages | run deadline plus the verification allowance | 465, 3420, 6420 |
| Job deadline of a PDF of p pages | twice the `pdf-run` handler deadline plus the job overhead allowance | 1230, 7140, 13140 |
| Job deadline of a text or subtitle job of b bytes | the `prepare` deadline for b, plus the `unit` handler deadline, plus the units (b divided by the bytes per unit, rounded up) times the allowance per unit, plus the job overhead allowance | 4030 for 20,000 bytes, 7110 for 170 kB |

The relation between size and time is turned round for text: no text job may hold a slot longer than the maximum deadline of 2 hours, and the text file ceiling is the largest round size whose derived deadline fits under it. For 170,000 bytes: 1700 units and 9 batches, so `prepare` gets 120 plus 9 times 10, which is 210, and the job gets 210 plus 3200 plus 1700 times 2 plus 300, which is 7110 seconds. The largest size that fits exactly is 174,500 bytes (1745 units, 7200 seconds); one unit more passes the maximum. The 2 seconds per unit is an assumption with no run behind it, and it can be wrong in either direction: it counts the units one after another although the worker runs several at once, and it leaves out the agent turns of the improvement stage. DT-061 A4 measures the time per unit and sets the ceiling, in the values file it takes over, to what the measured time fits under the same maximum. A job from a link, whose text size is not known at intake, gets the value for the text file ceiling.

The fenced transaction timeout is derived from the work inside the transaction. A handler whose work grows with the document (the `prepare` handler writing units and their queue items, DT-024 A1) writes in batches of at most the configured number of rows, each batch its own fenced transaction, so no transaction's work depends on the size of a document. The per-row allowance has no measurement of ours behind it yet: DT-061 A4 measures the slowest batch of a text file of the text file ceiling under load and replaces it.

The job deadline of a PDF holds one restart from the start at any moment (DT-065 A5). Two handler deadlines grow with the document and are functions of the item's payload: `pdf-run` of the page count and `prepare` of the size of the released file, because the number of batches `prepare` writes grows with the text. Every other kind has a fixed one. The bytes per unit is an allowance with no measurement behind it yet; a document that splits into more units than its size divided by that allowance can pass the `prepare` deadline, and it then fails with a code like any handler past its deadline. DT-061 A4 measures the whole `prepare` of a file of the text ceiling and compares it with the value this rule gives.

This module only computes. Enforcement is in the worker runtime: a handler past its handler deadline is ended (DT-057 A3), and a job past its job deadline, which intake computes with these rules and stores on the job row (DT-045 A6, lowered for a PDF once its page count is known, DT-054 A2), is failed by a reaper (DT-057 A5).

`assertDeadlines` checks: two heartbeats plus the supervision interval fit in the expiry; the fenced transaction timeout plus the connection wait is shorter than the heartbeat interval; every fixed handler deadline is longer than one fenced transaction timeout plus the connection wait; the run reaper interval is no longer than the expiry; the engine call is shorter than the claim lease; one model call fits in the improvement budget; the job deadline of a text file of the text file ceiling is no longer than the maximum deadline of a text job; the translator timeout is shorter than the PDF start-up allowance; sandbox plus scanner deadline is shorter than the `inspect-upload` handler deadline; the transcript fetch with its retry is shorter than its handler deadline; one model call fits in the `chat-turn` handler deadline; the header deadline is shorter than the body deadline; two upload renewals fit in the receive lease, and the upload reaper interval is no longer than it; every kind in the list it is given has a handler deadline. Each of these can fail while every other holds. What follows from a rule for any positive base values is not on the list and has no case: a job deadline is a sum that contains the `prepare` and `unit` handler deadlines or twice the `pdf-run` one, a `pdf-run` handler deadline contains its run deadline, and the bridge deadline is the translator timeout less a positive margin. Unrelated on purpose: the body deadline and the upload lease, which is renewed while bytes arrive, and the claim lease and the queue expiry, since a live handler keeps its item through the heartbeat.

## Acceptance

A1. The system shall hold every deadline, lease and ceiling in `packages/config/src/slices/deadlines.ts`, ship exactly the base values of the table in Context, compute the derived values from them by the stated rules, and expose each as a typed value a caller passes on as an argument; a derived value shall have no setter and no environment variable. → test: packages/config/src/deadlines/table.spec.ts::the shipped module equals the two tables with the derived results for 3, 200 and 400 pages and for files of 20,000 bytes and 170 kB, and a derived value cannot be overridden

A2. If any relation listed in Context is violated, or a kind in the given list has no handler deadline, then the system shall throw from `assertDeadlines` with a message that names both values of the violated relation, and on the shipped values it shall pass for a 3-page document and for a document of the page ceiling and refuse a run deadline for one page more. → test: packages/config/src/deadlines/relations.spec.ts::the shipped table passes for 3 pages and for the page ceiling, 401 pages is refused, and each relation, violated alone, is refused with both values named

A3. The system shall derive the fenced transaction timeout from the rows per transaction and the two allowances, so that changing the batch size changes the timeout, and the timeout plus the connection wait shall stay under the heartbeat interval for every batch size the module accepts. → test: packages/config/src/deadlines/fenced.spec.ts::the timeout follows the batch size and a batch size that pushes timeout plus wait to the heartbeat is refused

A4. If a base value is given a negative number, a zero where a duration or a count of rows is needed, or a value of the wrong unit through the environment, then the system shall refuse to load the slice and name the variable. → test: packages/config/src/deadlines/load.spec.ts::a negative, a zero and a non-numeric value are each refused with the variable named

## Test plan

Unit tests on Jest (ADR 0014). No database and no queue is involved.

A1 compares the shipped module with a literal copy of the two tables written in the test, every base value and every derived result.

A2 has one case per relation: it changes one base value so that exactly that relation fails and asserts the refusal with both values named. A relation added without a case fails a count assertion, so the list in Context and the list in the code cannot drift apart.

Mutation for A1: let the bridge improvement budget be read from the environment; the table test goes red on the override case.

Mutation for A2: drop the relation between the claim lease and the engine call; the relations test goes red on its case. Second mutation: set the default claim lease below the engine call; red on the shipped defaults. Third mutation: drop the relation between the model call and the improvement budget; the case that raises the claim lease until the budget is below one model call goes red.

Second mutation for A1: give `prepare` a fixed deadline of 120 seconds, or a text job a fixed deadline of 3600; the table test goes red on the 170 kB row. Fourth mutation for A2: drop the relation between the text file ceiling and the maximum deadline; the case that raises the ceiling to 175 kB goes red.

Mutation for A3: make the fenced transaction timeout a base value of 10; the test goes red when the batch size is doubled and the timeout stays.

Mutation for A4: accept zero for the heartbeat interval; the load test goes red.

## Must not

Import a package or know a table: the module holds numbers and relations, holds a deadline per named kind, and takes the list of registered kinds as an argument. Give a derived value a setter. Let a package hold a default duration of its own.

## Out of scope

Calling the check at start-up and refusing to start (DT-057 A6). Ending a handler or a job that is past its deadline (DT-057 A3, A5). The architecture check that no duration is read from the environment elsewhere (DT-057 A8). The limits of a plan (DT-078); this module holds only the ceilings no plan may pass. Measuring the values and writing the measured ones in: DT-061 takes `packages/config/src/slices/deadlines.ts` and `packages/config/src/deadlines/table.spec.ts` over and changes both itself (DT-061 A4); DT-030 A7 reads the translator timeout back.

## Open questions

- The shipped values. Default: the table in Context. Every base value is an assumption until a run measures it, and the only one with a run behind it is the per-page allowance (the probe took about 10 seconds a page). DT-030 A7 reads the translator timeout back. DT-061 A4 measures the per-row allowance, the bytes per unit, the allowance per unit and the per-page allowance, takes the values file and its table test over, and writes the measured values in itself.
- The batch size. Default: 200 rows, which keeps the derived timeout at 10 seconds; a measured slowest batch above half the timeout lowers the batch size, and the relation of A3 then holds by construction.
