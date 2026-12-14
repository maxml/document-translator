---
id: DT-106
title: Make deadline arithmetic exact over the whole accepted range and pin every relation at its edge
status: proposed
priority: P1
size: M
risk: high
epic: EP-09
depends_on: [DT-095]
owns: [packages/config/src/deadlines/derive.ts, packages/config/src/deadlines/*.spec.ts, packages/config/src/slices/deadlines.ts, docs/decisions/DT-095.md, docs/decisions/DT-106.md, docs/prompts/DT-106.md]
must_not_touch: [apps/**, packages/queue/**]
---
## Goal

`assertDeadlines` decides every relation correctly for every value the parser accepts, a value that is too large is refused with its own name, and a flipped operator turns a test red.

## Context

Found in the review of pull request #2 (DT-095).

- `toNs` computes `Math.round(seconds * 1e9)`, which is exact to the nanosecond only up to about 4,194,304 s, while the parser accepts up to 9,000,000 s with nine decimals. Above that bound about 7 % of random values come out 1 ns off (14,669 of 200,000 in one sampling; none below the bound). `UPLOAD_RENEW_INTERVAL_S=4291038.622927299` with `UPLOAD_LEASE_S=8582077.245854597` is accepted although twice the renew interval is 1 ns over the lease, and `4250377.244253998` / `8500754.488507996` is refused although the relation holds exactly.
- Count and integer variables have no upper bound and no safe-integer check. `FENCED_TX_ROWS=1000000000` fails later with an error that names a derived value; `PAGE_CEILING=9007199254740993` is read as ...992 without a word.
- The A1 override test passes the derived names only through the `env` argument, so reading `process.env.BRIDGE_IMPROVEMENT_BUDGET_S` directly in `derive.ts` (the mutation the DT-095 test plan names) keeps every spec green.
- Six relations have no case at equality, so their `<` or `<=` is not pinned: header-before-body, sandbox-scanner-in-inspect, transcript-fetch-in-handler, engine-call-under-lease, renewals-in-upload-lease, upload-reaper-in-lease.
- The slice header copied into `.env.example` points to `../deadlines/`, outside the repository from there. The DT-095 decision fragment introduces computed numbers as "Measured on the shipped values", and says every count refuses zero although the `*_RETRIES` counts accept it on purpose.

## Acceptance

A1. Every accepted seconds value converts to integer nanoseconds exactly, and the two pairs above are decided correctly. → test: `packages/config/src/deadlines/relations-exact-edge.spec.ts::exact near the cap`
A2. A count or integer variable above its cap or above `Number.MAX_SAFE_INTEGER` is refused with the variable's name. → test: `packages/config/src/deadlines/table.spec.ts::large counts are refused by name`
A3. A derived name set in `process.env` does not change any derived value. → test: `packages/config/src/deadlines/table.spec.ts::derived values ignore the process environment`
A4. Each of the six relations has one accept and one refuse case at its edge, written with literal expectations. → test: `packages/config/src/deadlines/relations.spec.ts::every relation is pinned at equality`
A5. The `.env.example` header names the path from the repository root, and the DT-095 decision fragment calls the numbers computed and states the zero rule as the code applies it. → command: `node tools/gen/all.mjs --check` exits 0

## Test plan

Mutation per item: restore the floating-point `toNs` (A1), drop the cap (A2), read the name from `process.env` (A3), flip any one of the six operators (A4); each makes its test fail.

## Must not

- Must not change a shipped default value.
