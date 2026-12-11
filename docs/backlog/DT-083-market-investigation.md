---
id: DT-083
title: Investigate the market, the competitors and why the product would be of interest (deferred)
status: proposed
priority: P3
size: S
risk: low
epic: EP-01
depends_on: []
owns: [docs/market/**, docs/decisions/DT-083.md, docs/prompts/DT-083.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

Deferred: not scheduled before submission. The product has a written answer to who its competitors are, why it would be of interest on the market, and which few numbers say whether it is doing well.

## Context

This project requires a business investigation before the administrator application grows: without it no KPI can be set, and without KPIs nobody knows what the administrator application should count. The administrator sections that are written down and not built (DT-087 to DT-091) all wait for this ticket.

The ticket is recorded and left as it is. Its questions: which products translate documents and video transcripts for the same audience (DECISIONS.md, "Who this is for"), what each charges and for what, where this product is different, who would pay and for which capability, and which measures follow from that.

## Acceptance

A1. The system shall contain `docs/market/competitors.md` with the competing products found, each with its source link, the date it was read, what it offers this audience and what it charges. → command: `node docs/market/check.mjs --competitors` exits 0 after resolving that every row has a link and a date

A2. The system shall state in `docs/market/position.md` why the product would be of interest on the market, for whom, and what it deliberately does not compete on, each claim next to the row of A1 or the measurement it rests on. → command: `node docs/market/check.mjs --position` exits 0 after finding a reference beside every claim

A3. The system shall list in `docs/market/kpis.md` the measures the product is judged by, each with its definition, the data it is computed from and the administrator section that would show it. → command: `node docs/market/check.mjs --kpis` exits 0 after finding the three fields for every measure

## Out of scope

Pricing decisions. Building anything in the administrator application (DT-087 to DT-091). The paid plan (DT-085, DT-086).

## Open questions

- Who does the investigation. Default: undecided; the ticket is recorded so that the administrator tickets have something to wait for.
