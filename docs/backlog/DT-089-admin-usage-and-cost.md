---
id: DT-089
title: Show usage, cost and the product's measures in the administrator application (deferred)
status: proposed
priority: P3
size: S
risk: low
epic: EP-07
depends_on: [DT-064, DT-077, DT-083]
owns: [apps/admin/src/usage/**, apps/api/src/admin-usage/**, packages/ui/src/screens/admin/usage/**, docs/decisions/DT-089.md, docs/prompts/DT-089.md]
must_not_touch: [apps/web/**, packages/ledger/**]
---
## Goal

Deferred: not scheduled before submission. An administrator sees what the service was used for and what it cost, and the few measures the product is judged by.

## Context

The administrator application shows one screen in this version (DT-077), and its menu entry Usage and cost does not navigate. This ticket is the section behind that entry.

It cannot be designed before the market investigation (DT-083): which measures matter is that ticket's third result (`docs/market/kpis.md`), and a screen of numbers chosen without it would count what is easy to count. Cost per document and per stage already comes from the ledger (DT-064).

## Acceptance

A1. When an administrator opens Usage and cost, the system shall show model calls, engine calls, cost and the share of blocks served from the memo, per day and per job, equal to what the cost report of DT-064 computes from the same ledger. → test: apps/api/src/admin-usage/usage.int.spec.ts::the per-day and per-job figures equal the cost report on a seeded ledger

A2. The system shall show every measure listed in `docs/market/kpis.md` with the definition written there, computed from the data that file names, and a measure in the file with no figure on the screen shall fail the check. → test: apps/api/src/admin-usage/kpis.int.spec.ts::every measure of the market file has a figure computed from its named data

A3. If the caller is not an administrator, then the system shall return no figure. → test: apps/api/src/admin-usage/guard.int.spec.ts::a user session and a token get no figure

## Test plan

Mutation for A1: count a call that has `reserved` and no `settled` event as paid; the figures differ from the cost report and the test goes red.

## Out of scope

Choosing the measures (DT-083). The cost report itself (DT-064). Showing cost to a user.

## Open questions

- Which periods are shown. Default: the last 7 and 30 days.
