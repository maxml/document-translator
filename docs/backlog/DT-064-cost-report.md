---
id: DT-064
title: Report cost per document and what dominates it from the ledger
status: proposed
priority: P0
size: S
risk: low
epic: EP-07
depends_on: [DT-022, DT-024]
owns: [tools/report/**, docs/evidence/cost/**, docs/decisions/DT-064.md, docs/prompts/DT-064.md]
must_not_touch: [packages/ledger/**]
---
## Goal

One command answers "what does one translated document cost you, and what dominates that cost?" from the ledger, and its output is the only source of the cost numbers the repository publishes.

## Context

The brief: "We expect you to know what your service costs per document, because we will ask", and DECISIONS.md must carry the measured cost per document.

The ledger (DT-018) records every engine call and every model call with its stage, usage and cost, and exposes one reader for totals. This command is a consumer of that reader. It computes nothing about price on its own: a number that exists in two places drifts.

## Acceptance

A1. The system shall print, per job and in aggregate, the engine calls and characters, the model tokens and cost by stage, the units served from the memo, the total, and the component with the largest share, and on a seeded ledger these values shall equal the sums over the settled rows of every attempt, including attempts settled with an error status that carry a cost. → test: tools/report/src/cost.int.spec.ts::the report equals the sums over the settled rows of a seeded ledger

A2. If a settled call has an unknown price, then the system shall show the affected totals as unknown with the number of unpriced calls, and shall show paid attempts that are reserved with no settlement on their own line as possibly paid, apart from abandoned engine attempts, which cost nothing. → test: tools/report/src/cost.int.spec.ts::unknown prices and outcome-unknown calls are shown and not counted as zero

A3. When the command runs with an output directory, the system shall save the raw rows it read and the printed summary under `docs/evidence/cost/`, and a second run with `--from` on that directory shall print the same summary with no database. → command: `node tools/report/cost.mjs --out docs/evidence/cost/<run>` then `node tools/report/cost.mjs --from docs/evidence/cost/<run>` print identical summaries

## Test plan

The integration test seeds a PostgreSQL ledger with stated costs across the three stages, a logical call with two attempts (one settled with an error status and a cost, one with success), one unpriced call, one paid reservation with no settlement, one abandoned engine attempt and units whose `text_source` is `memo` or `shared_call` and that therefore have no ledger rows (DT-024), then compares the report with sums computed in the test from the seed. The architecture check in the same suite asserts that the command imports the ledger reader and no table of its own.

A3 is the reader test for the saved rows: DT-071 takes the cost per document for DECISIONS.md from a saved run and DT-099 reruns `--from` on it.

Mutation for A1: sum reserved rows together with settled rows; the report test goes red.

Mutation for A2: treat an unknown price as zero; the unknown price test goes red.

## Out of scope

Prices themselves (DT-022 owns the price table). Latency (DT-061). A cost screen in the web app. Cost of the machines the stack runs on, which DECISIONS.md states in words.

## Open questions

- Which documents the published number is for. Default: the 200-page PDF of the load test, a 20-minute transcript and a two-page Markdown file, each reported on its own line, with and without the improvement stage.
