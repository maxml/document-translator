---
id: DT-035
title: Verify the YouTube link path from a cloud address (deferred)
status: proposed
priority: P3
size: S
risk: low
epic: EP-03
depends_on: [DT-032]
owns: [docs/evidence/cloud-address/**, docs/decisions/DT-035.md, docs/prompts/DT-035.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

Deferred: not scheduled before submission. The link path is run from a machine at a cloud provider, the result is recorded, and a decision is written down for the case that it is blocked.

## Context

DECISIONS.md, "A YouTube link may not work from a cloud machine": checking the link path from a cloud address is a separate task for later and is not worked before submission. The README says that YouTube blocks addresses of cloud providers and that a link may fail on a cloud machine; file upload remains.

What the first version does instead: the link path was verified from a residential address only. On a block the job fails with `source_blocked` and the message offers file upload (DT-032). The README and DECISIONS.md state this limitation.

## Acceptance

A1. When this ticket is picked up, the system shall hold under `docs/evidence/cloud-address/` the raw output of the manual live command of DT-032 run from at least one cloud provider address, for an authored-caption video and an auto-caption video, with date, provider, region and tool version. → command: `ls docs/evidence/cloud-address` lists one raw log per run and a `README.md` that states the outcome of each

A2. If a recorded run was blocked, then the system shall show that the job ended with `source_blocked` and the upload offer, taken from the status resource of a job submitted on that machine. → command: the recorded status response `docs/evidence/cloud-address/status.json` contains `"code":"source_blocked"`

A3. The system shall state in `docs/evidence/cloud-address/README.md` one decision for the blocked case, chosen from keeping upload as the only path, the official API path of DT-033, or a paid proxy, and shall record the same outcome in this ticket's decisions fragment, from which DECISIONS.md is generated. → command: `grep -n "cloud" docs/decisions/DT-035.md DECISIONS.md` shows the same outcome as the evidence README

## Out of scope

Any code change. Building a proxy.

## Open questions

- Which provider and region to test from. Default: one machine at one large provider in the region where reviewers are likely to run the stack.
- What to do if blocked. Default: keep file upload as the path that always works and schedule DT-033.
