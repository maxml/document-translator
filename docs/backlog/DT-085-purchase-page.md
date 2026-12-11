---
id: DT-085
title: Lead the upgrade button to a page where a user can buy more (deferred)
status: proposed
priority: P3
size: S
risk: high
epic: EP-02
depends_on: [DT-079]
owns: [apps/web/src/upgrade/**, apps/web/app/upgrade/**, packages/ui/src/screens/translator/upgrade/**, docs/decisions/DT-085.md, docs/prompts/DT-085.md]
must_not_touch: [apps/api/src/jobs/**]
---
## Goal

Deferred: not scheduled before submission. A click on the upgrade button, on the main screen or in Settings, opens a page where the user can buy something more for their account.

## Context

In this version the upgrade button is present and inert in both places (DT-079 A2). This ticket gives it a destination. What is offered on the page is the subject of DT-086, and what an account gets after buying is a change of its plan (DT-078), which the checks already read.

## Acceptance

A1. When a signed-in user activates the upgrade button on the new translation screen or on the Settings screen, the system shall open the same upgrade page from both, and the button shall no longer be marked as not available. → test: apps/web/src/upgrade/navigation.e2e.spec.ts::the button on both screens opens the upgrade page

A2. When the upgrade page is opened, the system shall show the account's current plan with its limits and what can be bought in addition, each with its price and what it changes, read from the API. → test: apps/web/src/upgrade/offer.e2e.spec.ts::the page shows the current plan and each offer with its price and effect

A3. When a purchase is completed, the system shall put the account on the bought plan, the Settings screen shall show the new limits, and the next upload shall be checked against them. → test: apps/web/src/upgrade/purchase.e2e.spec.ts::after a purchase with the test payment provider the account's limits are the new plan's on Settings and at the next upload

## Test plan

Browser tests run against the compose stack with a test payment provider behind an interface, so no test reaches a real one.

Mutation for A3: change the plan when the payment is started and before it is confirmed; the purchase test goes red on the case of an abandoned payment, where the limits must stay the old plan's.

## Must not

Hold card data in this service. Change a plan before the payment is confirmed. Build any of this before the ticket is scheduled.

## Out of scope

What is sold and on which terms (DT-086). The payment provider, which is chosen when this ticket is scheduled. Invoices and refunds.

## Open questions

- One page for every offer or a page per offer. Default: one page.
- Which payment provider. Default: undecided.
