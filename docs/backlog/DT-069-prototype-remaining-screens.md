---
id: DT-069
title: Prototype the remaining screens and assign each to the ticket that builds it
status: proposed
priority: P2
size: M
risk: low
epic: EP-00
depends_on: [DT-004]
owns: [docs/design/prototype/history/**, docs/design/prototype/tokens/**, docs/design/prototype/glossary/**, docs/design/prototype/chat/**, docs/design/prototype/admin/**, docs/design/screens.json, docs/decisions/DT-069.md, docs/prompts/DT-069.md]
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

## Acceptance

A1. When a screen or state in the inventory names this ticket in `prototype`, the system shall have a page for it that opens from the file system, with the states: history empty, the first page of many with the page controls and the count, the last page, and a failed job opened; tokens with none, with a new token shown once and with a revoked token; the account's glossary empty, with terms and with a refused file, and the system glossary read only; the glossary choice on the new translation form with the system glossary selected by default; chat idle, with a turn running, with changed blocks listed and with the budget reached. → command: `node docs/design/prototype/check.mjs --links --prototype DT-069` exits 0 and `--states history,tokens,glossary,chat` exits 0

A2. The system shall name in the inventory, for each of these screens, the ticket that builds it, and for the blocked accounts list, the lift of a block and the on-call view the value `api-only` with the route that serves it, and an entry with neither shall fail the check. → test: docs/design/prototype/check.spec.mjs::a screen with no builder and no api-only route fails

A3. The system shall show on the tokens screen that a token is for the MCP server, with how to connect to it: the configuration snippet with the token placeholder and the three verification steps, equal in text to the section of `docs/mcp.md` they come from, and the plaintext token only in the state right after creation. → command: `node docs/design/prototype/check.mjs --states tokens --snippet` exits 0 after comparing the snippet and the steps with `docs/mcp.md` when that file exists and with the draft beside the page until then

A4. The system shall make every page of this ticket reachable from the navigation of the core prototype, style it only with the token variables and show Ukrainian sample text where document content is displayed. → command: `node docs/design/prototype/check.mjs --links --tokens` exits 0 over the whole prototype

## Test plan

The check script of DT-004 is reused; this ticket adds fixtures for an entry with no builder and for a tokens page that shows the plaintext outside the creation state.

The inventory entries written here are read by DT-048, DT-097 and DT-082 (their screens and states), by the inventory check of DT-076 A3 and by DT-098 (which screens to open).

## Out of scope

The core screens, the Settings screen and the administrator application's screens (DT-004). Application code (DT-048, DT-082). Pages for the administrator sections that are not built (DT-087 to DT-092). Adding terms to an existing glossary and copying one (DT-084). Any width other than desktop (DT-093).

## Open questions

- Pages for the three administrator tasks that stay API routes. Default: none in this version, since the routes and the README cover them; the ticket that builds the Accounts section (DT-087) or the Jobs section (DT-088) puts its id into `built_by` of those entries and adds its pages under `docs/design/prototype/admin/`.
- Where the chat panel sits. Default: beside the result.
