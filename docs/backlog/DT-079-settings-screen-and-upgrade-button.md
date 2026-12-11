---
id: DT-079
title: Show the account's plan and limits on a Settings screen with an upgrade button
status: proposed
priority: P1
size: M
risk: low
epic: EP-02
depends_on: [DT-041, DT-076, DT-078]
owns: [apps/web/src/settings/**, apps/web/app/settings/**, packages/ui/src/screens/translator/settings/**, docs/decisions/DT-079.md, docs/prompts/DT-079.md]
must_not_touch: [apps/api/**, apps/web/src/translate/**]
---
## Goal

A user opens Settings in their profile and sees which plan the account is on and what its limits are, and finds there, and on the main screen, the button that will later lead to buying more.

## Context

This project requires that limits are not placed in front of the user on the upload form. They are settings in the user's profile, and that is the place where an upgrade is offered; the same offer is wanted on the main screen. In this version the button exists and does nothing: the page it will lead to is DT-085, written down and not scheduled.

The screen reads `GET /account/settings` (DT-078 A5): the e-mail, the plan's name and the four limits. It shows them and edits nothing. "Translations at once" on this screen is the plan's limit on the account's jobs in flight (DT-078 A7). The number of uploads the server receives at once from one account is a protective value of the HTTP edge and is not shown.

The main screen is the new translation screen of DT-041, which renders the upgrade button from the interface package in its header (DT-041 A1) and shows no limit value. This ticket adds the Settings feature through the navigation slot of DT-041 and edits no file of that ticket. Both buttons are one component of `packages/ui`, created by DT-041 with the main screen and reused here, so the day it gets a destination it gets it in both places.

The screen and its states are drawn in the prototype by DT-004 and listed in the inventory with this ticket as the builder.

## Acceptance

A1. When a signed-in user opens Settings, the system shall show the account's e-mail, the name of its plan and its four limits (largest PDF, largest text or subtitle file, most pages, translations at once) with the values `GET /account/settings` returns, in the units a person reads (MiB, pages, a count), and shall show the loading and the failed-to-load states of the inventory. → test: apps/web/src/settings/settings.e2e.spec.ts::the screen shows the plan and the four limits of the signed-in account, and of a second account on another plan its own values

A2. The system shall show an upgrade button on the Settings screen and on the new translation screen, both rendered by one component of `packages/ui`, present, visibly marked as not available yet, and inert: activating either by pointer or by keyboard shall change no address, send no request and open nothing. → test: apps/web/src/settings/upgrade-button.e2e.spec.ts::the button is on both screens, is one component, and activating it changes no address and sends no request

A3. The system shall show no limit value on the new translation screen, the job screen or the result screen outside an error message that reports a limit the user has hit. → test: apps/web/src/settings/no-limits-up-front.e2e.spec.ts::the upload form shows none of the four values of the account's plan, and a file over the size limit shows the value inside its file_too_large message

A4. The system shall add Settings to the navigation through its own `nav.ts`, declare its screens in its own `screens.ts`, take every element from `packages/ui`, and have a story for every state of the Settings screen in the inventory. → command: `node tools/ui/inventory-stories.mjs --ticket DT-079` exits 0, `node tools/ui/no-local-elements.mjs apps/web` exits 0, and `pnpm nx run web:screens --json` lists the Settings screen

## Test plan

Browser tests run with Playwright against the compose stack with the engine stand-in. A1 seeds a second plan in the database for one account, as DT-078 A3 does, so the screen is shown to read the account's own plan and no constant.

A3 reads the four values of the account's plan from the API and searches the rendered text of the three screens for each of them.

Mutation for A1: render the limits from constants in the component; the second account's case goes red.

Mutation for A2: give the button a link to a placeholder page; the test goes red on the changed address.

Mutation for A3: add a "Limits" card to the upload form; the test goes red on the first value found.

## Out of scope

The plan and its limits (DT-078). The page where a user buys more (DT-085) and the subscription (DT-086), both written down and not scheduled. Changing the e-mail or the password. A mobile layout (DT-093, not scheduled).

## Open questions

- Where the upgrade button sits on the main screen. Default: in the header next to the account menu, as the prototype draws it.
- What the inert button says. Default: "Upgrade" with the note "Coming soon" beside it, so nobody takes it for a broken control.
