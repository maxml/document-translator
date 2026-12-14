---
id: DT-102
title: Make the workspace checks fail when git fails and hold the API and worker to Jest
status: proposed
priority: P1
size: S
risk: low
epic: EP-09
depends_on: [DT-001]
owns: [tools/workspace/product.mjs, tools/workspace/check.mjs, tools/workspace/product.spec.mjs, tools/workspace/check.spec.mjs, docs/decisions/DT-102.md, docs/prompts/DT-102.md]
must_not_touch: []
---
## Goal

A workspace check that cannot read the tree says so and exits non-zero, and the test-runner rule covers the API and the worker.

## Context

Found in the review of pull request #6 (DT-001).

`tools/workspace/product.mjs` never checks the exit status of `git ls-files`. When git fails, for example on a CI checkout with a "dubious ownership" error or with no git binary, the file list is empty and every DT-001 A8 rule passes with nothing read. Run outside a repository on a directory holding a Cyrillic comment and a `git+https` dependency, it printed "product: all rules hold" and exited 0. The later `ls-files -s` and remote calls have the same gap. `documents.mjs` already treats this failure as exit 2.

`tools/workspace/check.mjs` exempts every project under `apps/` from the Jest rule, so `api` and `worker`, which DT-001 A4 requires to run on Jest, could switch to Vitest or drop their tests and the check would still pass. Projects under `apps/` with no test target at all are skipped silently.

## Acceptance

A1. `product.mjs` exits with a non-zero status and prints the failing git command when any git call it makes fails. → test: `tools/workspace/product.spec.mjs::outside a repository the check fails`
A2. The Vitest exemption names the web and admin applications only; `apps/api` or `apps/worker` with a Vitest test target or with no test target fails the check. → test: `tools/workspace/check.spec.mjs::api and worker are held to jest`

## Test plan

Mutation for A1: drop the status check and the spec run outside a repository passes, so A1 fails. Mutation for A2: restore the `apps/` prefix and the fixture with `apps/api` on Vitest passes.
