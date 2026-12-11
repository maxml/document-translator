---
id: DT-008
title: Run the checks in CI with the network blocked
status: proposed
priority: P0
size: S
risk: high
epic: EP-00
depends_on: [DT-007]
owns: [.github/workflows/ci.yml, tools/ci/**, docs/decisions/DT-008.md, docs/prompts/DT-008.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

Every pushed commit is checked the same way, with no provider key and with no route to the internet while tests run, so a test that calls a real service cannot pass by accident.

## Context

The brief requires that tests do not call the real provider and asks for "tests that would catch a regression someone else introduces next month". It also lists a passing test suite and no committed secrets in its checklist.

Integration tests start containers (PostgreSQL, and later the engine, the scanner and the sandbox). With the network blocked those images cannot be pulled during the test step, so the pipeline pulls every image the tests name before it closes the network.

The clone-and-start run of DT-001 (with and without submodules) is a job of this pipeline. The end-to-end workflows that kill containers belong to their own tickets.

## Acceptance

A1. When a commit is pushed, the system shall run lint, type check, unit and integration tests, every generator in check mode, `pnpm run check:product` (the command of DT-001 A8 that runs every discovered `tools/*/product-check.mjs`, so a later ticket adds a product-wide check without an edit to the workflow) and a secret scan over the pushed commits, with no provider key in the environment. → command: the `ci` workflow run on this ticket's commit is green and its log shows each of the six steps, the list of product checks that ran, and an empty provider key variable

A2. While the test step runs, the system shall have no route to any public host, having pulled beforehand every image listed by `tools/ci/images.sh`, and a test that opens a socket to a public host shall fail the step. → command: `tools/ci/network-block.sh --self-test` exits 0 after a probe test that connects to a public address fails and a test that uses a pre-pulled image passes

A3. When a commit is pushed, the system shall clone it twice into empty directories, once with submodules and once without, copy `.env.example` to `.env` in each, and start the stack in each with `docker compose up --build --wait`, and start the first clone once more with no `.env` (DT-001 A2). → command: the `ci` workflow log shows both clone jobs and the start with no `.env` with every service healthy

## Test plan

`tools/ci/images.sh` derives the image list from the compose files and the test container configuration, so a new test container is pre-pulled without a hand edit. The self-test of A2 runs locally as well as in the pipeline.

Mutation for A2, block: remove the network block; the self-test goes red because the probe test passes.

Mutation for A2, pre-pull: drop one image from the pre-pull step; the self-test goes red on the image pull inside the blocked step.

Mutation for A1: commit a fixture file that holds a key in a known format on a throwaway branch; the secret scan step goes red.

## Must not

Put a provider key or any secret into the workflow or its variables. Allow the network for the test step to make a test pass. Skip a failing check with a continue-on-error setting.

## Out of scope

The kill-and-restart workflows (DT-047, DT-073). The version freshness check, which needs the network and runs by hand (DT-006). Deployment of any kind.

## Open questions

- How the network is blocked on the hosted runner. Default: the test step runs in a container attached to a network marked internal; a runner where that is unavailable would need firewall rules in the step and the same self-test.
