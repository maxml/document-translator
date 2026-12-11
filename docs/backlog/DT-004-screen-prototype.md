---
id: DT-004
title: Build a clickable prototype of the core screens next to the design document
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: [DT-007, DT-046]
owns: [docs/design/README.md, docs/design/screens.json, docs/design/messages.draft.json, docs/design/prototype/**, docs/decisions/DT-004.md, docs/prompts/DT-004.md]
must_not_touch: [apps/**, packages/**, docs/design/messages.json]
---
## Goal

Before any interface code is written, every core screen and every state it can be in exists as a page that can be clicked through, and an inventory says which ticket builds each screen.

## Context

This project requires a prototype of the screens next to the design document before the interface is implemented, so what will be on the screen is settled before it is built. The web interface ticket (DT-041) and every later interface ticket read the inventory this ticket creates.

The brief weighs user experience on three things: branding, "clear feedback while a translation is in flight" and "graceful, specific error handling". The prototype therefore shows states, and a screen drawn only in its happy state does not count.

The audience runs one YouTube channel in several languages (DECISIONS.md, "Who this is for"). The input is a YouTube link or a file, on both doors. The source language is an optional field the user sees at once and is detected only when left empty (DECISIONS.md, "The user names the source language, detection is the fallback").

Core screens, prototyped here: register and sign in; new translation; job in flight; result; the Settings screen of the profile with the account's plan and limits; the administrator application's sign-in and its one screen, the overview; and the error states, including the suspended account. The remaining screens (history, glossary, access tokens, chat) are listed in the inventory here and prototyped by DT-069.

The prototype is a donor and an explanation. It shows what will be on a screen and how it behaves, and it is no part of the application: nothing under `apps/` or `packages/` imports from it (DT-076 A4), and the elements and screens of the application live in the interface package with a story per state (DT-076 A3). It is drawn at desktop width; a mobile layout is DT-093, written down and not scheduled.

Four things on these screens were settled by review of an earlier draft and are fixed here. On the new translation screen the source language field is on the left and the target language field on the right. No limit of the account is shown on the upload form or anywhere before the user hits it: limits are on the Settings screen, and a limit that is hit appears inside its specific message. An upgrade button is on the Settings screen and on the new translation screen, present and marked as not available yet. And the work of the improvement stage is visible: the job screen shows the stage with its progress, and the result shows each improved block with the engine's translation, the improved translation and the reason it was flagged.

The administrator application is a separate application with its own header and sign-in. Its overview shows service health per service and a summary of accounts, and its menu lists Accounts, Jobs, Usage and cost, System glossary and Settings as entries that do not navigate. Pages for those sections are not drawn here: each belongs to a ticket that is written down and not scheduled (DT-087 to DT-091) and enters the inventory when that ticket is taken. The translator shows no link to the administrator application.

`docs/design/screens.json` holds, for every screen and state: the data it shows, `prototype` (the ticket that prototypes it), and `built_by` (the ticket that builds it in the application, or `api-only` with the route that serves it). An `api-only` entry has no page in the application. Whether a screen is already built is not written here: the application declares its built screens itself (DT-041), so tickets that build screens at the same time never edit this file.

The message table has two files. `docs/design/messages.json` is generated (DT-007 A7) from the message fragments that sit next to each error catalogue file, and nobody edits it by hand. `docs/design/messages.draft.json` is the hand-written file of this ticket: it holds the message and the next step for every error code the core screens show, drafted before the tickets that define those codes exist. Once a domain ticket lands its catalogue file with its fragment, the fragment's wording replaces the draft entry in the generated table, and a code added later by any ticket appears in the table without an edit here. The prototype is checked against the table as it was generated when this ticket lands: that copy is committed next to the pages, and the check reads nothing that a later ticket changes. The check is therefore no gate on later tickets. A code added later is covered where it is added: the generator's check fails a code that has no message in its own domain's fragment (DT-007 A7), and that check is passed by the ticket that adds the code. Whether built screens show the current wording is checked on the application (DT-041 A3, DT-098).

The prototype is static HTML that opens from the file system with no build step and no server, styled only by the tokens from DT-046.

## Acceptance

A1. The system shall list in `docs/design/screens.json` every screen and every state of each screen with the data it shows and the fields `prototype` and `built_by`, an entry whose `built_by` is neither a ticket id nor `api-only` with a route shall fail the check, and `docs/design/README.md` shall present the same list for a human reader. → command: `node docs/design/prototype/check.mjs --inventory` exits 0 and prints the screen and state counts per builder

A2. When a screen or state in the inventory names this ticket in `prototype`, the system shall have a page for it that opens from the file system, and every link in the prototype shall resolve. → command: `node docs/design/prototype/check.mjs --links --prototype DT-004` exits 0

A3. The system shall show the job in flight in each of these states: checking the upload, queued, running with stage and percent, the improvement stage running with the number of flagged blocks and how many are handled, reconnecting after a lost connection, finished with flagged blocks listed and the count of blocks the model improved, failed with a code, cancelled. → command: `node docs/design/prototype/check.mjs --states job` exits 0

A4. The system shall draft in `docs/design/messages.draft.json` one message and one next step for every error code the core screens show, the prototype shall show every entry of the table as generated when this ticket lands, a copy of which is committed as `docs/design/prototype/messages.snapshot.json`, with the wording of that copy, and a message equal to a generic sentence, or an entry of the copy that no prototype page shows, shall fail the check; the check shall read the draft file and the copy only, so that a code a later ticket adds through its fragment cannot turn it red. → test: docs/design/prototype/check.spec.mjs::every entry of the committed copy is shown with a specific message and a next step, and a fixture table with one more code leaves the check green

A5. The system shall show on the new translation screen a choice between a file and a YouTube link, the optional source language field on the left with the required target language field to its right, the upgrade button marked as not available yet, and no limit value outside an error message; and on the result screen the language that was used and whether the user gave it or it was detected, and for each improved block the engine's translation, the improved translation and the reason it was flagged. → command: `node docs/design/prototype/check.mjs --states new-translation,result` exits 0 after finding the source field before the target field in the form with no style that reverses the row (the side each field is rendered on is measured in the built interface, DT-041 A1), no limit card, and the three parts of an improved block

A6. The system shall show the Settings screen with the plan's name, its four limits and the upgrade button marked as not available yet, the administrator sign-in in the states signed out, wrong password and role refused, and the administrator overview with all services up, one degraded and one down, with the accounts summary and with the five menu entries that do not navigate; no page of the translator shall link to the administrator application. → command: `node docs/design/prototype/check.mjs --states settings,admin-sign-in,admin-overview` exits 0 after finding each state, the menu entries without a target and no link from the translator pages to `admin/`

A7. The system shall style the prototype only with the token variables and shall show Ukrainian sample text on every screen that displays document content. → command: `node docs/design/prototype/check.mjs --tokens` exits 0 and reports no raw colour value

## Test plan

The check script parses the prototype pages and the inventory. It has a test on a fixture with a missing state, a dead link, a generic message and an entry with no `built_by`.

The prototype shows the error messages through one generic error page that renders any entry of the generated table by its code, next to the pages that show the core errors in place. A code added later by a fragment is therefore shown by the generic page without a new page. The check's last clause runs the check on a fixture copy of the table with one code more than the committed copy and asserts it stays green, which is the property that later tickets rely on.

Mutation for A4: make the check read the generated `docs/design/messages.json` in place of the committed copy; the fixture case goes red, which is the failure every later ticket with a new code would have met.

`docs/design/screens.json` and the generated `docs/design/messages.json` are durable records with readers: DT-041 reads the entries whose `built_by` names it and renders its messages from the second file as it is generated at that time, and the final procedure run (DT-098) opens every screen the application declares as built and compares it with its entry here.

## Out of scope

The remaining screens (DT-069). Working code behind any screen. Pages for the administrator sections behind the menu (DT-087 to DT-091). Any width other than desktop: a mobile layout is DT-093, written down and not scheduled.

## Open questions

- Side-by-side preview of source and translation. Default: shown on the result screen for Markdown and transcripts, and omitted for PDF, where the file itself is the preview.