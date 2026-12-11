---
id: DT-069
title: Prototype the remaining screens and assign each to the ticket that builds it
status: proposed
priority: P2
size: M
risk: low
epic: EP-00
depends_on: [DT-004]
owns: [docs/design/prototype/history/**, docs/design/prototype/tokens/**, docs/design/prototype/glossary/**, docs/design/prototype/chat/**, docs/design/prototype/admin/**, docs/design/prototype/remaining-check.mjs, docs/design/prototype/remaining-check.spec.mjs, docs/design/prototype/remaining-fixtures/**, docs/design/screens.json, docs/decisions/DT-069.md, docs/prompts/DT-069.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

Every screen outside the core flow either has a prototype page and a ticket that builds it, or is marked in the inventory as reached through the API only, so no screen is promised that nobody builds.

## Context

DT-004 prototypes the core flow and creates the inventory `docs/design/screens.json`. This ticket covers the rest: translation history with its pagination, the glossary screen, access tokens with the description of how to connect to the MCP server, and the chat panel on a finished translation.

The history and token screens are built by DT-048, the glossary screen and the glossary choice by DT-097, and the chat panel by DT-082. The administrator application's sign-in and overview are drawn by DT-004 and built by DT-077. Three administrator tasks stay API routes with no page in this version: the list of blocked accounts and rejected uploads and the lift of a block (DT-053), and the on-call view (DT-063). The inventory says so with `built_by` set to `api-only` and the route, and the final procedure run (DT-098) opens only screens the application declares as built.

The glossary screen follows the rule of DT-096 and DT-026: an account has one glossary of its own, and the system glossary is shown read only. There are no named or topical glossaries and no way to choose none. A term is shown with its key and its form, in the two line forms DT-096 defines. The choice between the two glossaries, with the system glossary as the default, is a field of the new translation form that DT-097 adds.

The tokens page says what a token is for: it connects an editor to the MCP server, and the page describes how, with the configuration and the three verification steps in the same words as the README section (DT-066).

The pages follow the rules of DT-004: static HTML, token variables only, every state shown, desktop width, and no part in the application.

Two files of DT-004 are involved, and the rule for each is different. The inventory `docs/design/screens.json` passes to this ticket: DT-004 creates it, this ticket depends on DT-004 and takes the file over to add its entries, and no ticket after this one edits it (the backlog index lists the takeover). The check script of DT-004 and its test file stay DT-004's and are not edited here: this ticket runs that script with the modes it already has, and what it needs beyond them lives in its own script, `docs/design/prototype/remaining-check.mjs`, with its own test file and fixtures.

The tokens page of the prototype is a donor, drawn before the recipe exists: `docs/mcp.md` is written by DT-066, several waves later, and may change after this ticket is done. This ticket therefore keeps the draft of the snippet and the three steps beside the page, `docs/design/prototype/tokens/mcp-draft.md`, and checks the page against that draft only. That the shipped texts are equal is checked where they ship: the built tokens screen against `docs/mcp.md` (DT-048 A2) and the README against the same file (DT-070).

## Acceptance

A1. When a screen or state in the inventory names this ticket in `prototype`, the system shall have a page for it that opens from the file system, with the states: history empty, the first page of many with the page controls and the count, the last page, and a failed job opened; tokens with none, with a new token shown once and with a revoked token; the account's glossary empty, with terms and with a refused file, and the system glossary read only; the glossary choice on the new translation form with the system glossary selected by default; chat idle, with a turn running, with changed blocks listed and with the budget reached. → command: `node docs/design/prototype/check.mjs --links --prototype DT-069` exits 0 and `--states history,tokens,glossary,chat` exits 0

A2. The system shall name in the inventory, for each of these screens, the ticket that builds it, and for the blocked accounts list, the lift of a block and the on-call view the value `api-only` with the route that serves it, and an entry with neither shall fail the check. → test: docs/design/prototype/remaining-check.spec.mjs::a fixture inventory with a screen that has no builder and no api-only route fails by the screen's name and the inventory of the tree passes

A3. The system shall show on the tokens screen that a token is for the MCP server, with how to connect to it: the configuration snippet with the token placeholder and the three verification steps, equal in text to the draft `docs/design/prototype/tokens/mcp-draft.md`, and the plaintext token only in the state right after creation. → command: `node docs/design/prototype/remaining-check.mjs --tokens-page` exits 0 after comparing the snippet and the steps of the page with the draft and finding the plaintext in the creation state alone, and exits non-zero on the fixture page that shows the plaintext in the list state

A4. The system shall make every page of this ticket reachable from the navigation of the core prototype, style it only with the token variables and show Ukrainian sample text where document content is displayed. → command: `node docs/design/prototype/check.mjs --links --tokens` exits 0 over the whole prototype

## Test plan

The check script of DT-004 is run as it is, for links, states and tokens. This ticket's own script holds the two checks DT-004's does not have, with fixtures under `docs/design/prototype/remaining-fixtures/`: an inventory entry with no builder, and a tokens page that shows the plaintext outside the creation state.

Mutation for A2: accept an entry whose `built_by` is empty; the fixture inventory passes and the test goes red.

Mutation for A3: compare the steps only and skip the snippet; a page whose snippet differs from the draft passes and the command goes red on its fixture.

The inventory entries written here are read by DT-048, DT-097 and DT-082 (their screens and states), by the inventory check of DT-076 A3 and by DT-098 (which screens to open).

## Out of scope

The core screens, the Settings screen and the administrator application's screens (DT-004). Application code (DT-048, DT-082). Pages for the administrator sections that are not built (DT-087 to DT-092). Adding terms to an existing glossary and copying one (DT-084). Any width other than desktop (DT-093).

## Open questions

- Pages for the three administrator tasks that stay API routes. Default: none in this version, since the routes and the README cover them; the ticket that builds the Accounts section (DT-087) or the Jobs section (DT-088) puts its id into `built_by` of those entries and adds its pages under `docs/design/prototype/admin/`.
- Where the chat panel sits. Default: beside the result.
