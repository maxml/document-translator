---
id: DT-086
title: Offer a monthly subscription for gated capabilities (deferred)
status: proposed
priority: P3
size: S
risk: high
epic: EP-02
depends_on: [DT-078, DT-085]
owns: [packages/plans/src/subscription/**, docs/decisions/DT-086.md, docs/prompts/DT-086.md]
must_not_touch: [packages/auth/**]
---
## Goal

Deferred: not scheduled before submission, and not worked out. A user pays monthly for capabilities that the free plan does not give.

## Context

This ticket is recorded so the idea is not lost. It has not been designed, and it is not to be designed until it is scheduled. Two gated capabilities are named so far: more than two translations at once, and larger documents. Both are limits of a plan already (DT-078): translations at once counts an account's jobs in flight and is enforced at intake for the free plan from the first version (DT-078 A7), so a subscription is a paid plan with other numbers in those columns. A change of plan applies to the next job and never to one already accepted (DT-078 A3).

## Acceptance

A1. Where an account holds an active monthly subscription, the system shall apply the subscription plan's limit on translations at once, which is above two. → test: packages/plans/src/subscription/limits.int.spec.ts::a subscribed account runs a third translation at once and a free account is refused

A2. Where an account holds an active monthly subscription, the system shall apply the subscription plan's limits on document size and page count, which are above the free plan's. → test: packages/plans/src/subscription/limits.int.spec.ts::a subscribed account uploads a document over the free limits and a free account is refused

A3. When a subscription ends without renewal, the system shall put the account back on the free plan for new uploads and keep its earlier results readable. → test: packages/plans/src/subscription/lapse.int.spec.ts::a lapsed subscription returns the account to the free limits and its finished jobs stay downloadable

## Test plan

Mutation for A3: leave a lapsed account on the subscription plan; the lapse test goes red on an upload over the free limits that is accepted.

## Must not

Design or build this before it is scheduled.

## Out of scope

Everything not named above: prices, trial periods, billing, taxes, the payment provider, and any further gated capability.

## Open questions

- Which capabilities are gated beyond the two named. Default: none until the market investigation (DT-083) says what people would pay for.
