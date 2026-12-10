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

DT-004 prototypes the core flow and creates the inventory `docs/design/screens.json`. This ticket covers the rest: translation history, the glossary tables, access tokens with the MCP configuration snippet, the chat panel on a finished translation, and the administrator views (blocked accounts, rejected uploads, the on-call view).

The history, token and glossary screens are built by DT-048 and the chat panel by DT-082. The administrator views and the on-call view are served as API routes by DT-053 and DT-063 and have no page in the application in the first version. The inventory says so with `built_by` set to `api-only` and the route, and the final procedure run (DT-098) opens only screens the application declares as built.

The pages follow the rules of DT-004: static HTML, token variables only, every state shown.

## Acceptance

A1. When a screen or state in the inventory names this ticket in `prototype`, the system shall have a page for it that opens from the file system, with the states: history empty, with jobs and with a failed job; tokens with none, with a new token shown once and with a revoked token; glossary with no table, with a table and with a refused file; chat idle, with a turn running, with changed blocks listed and with the budget reached. → command: `node docs/design/prototype/check.mjs --links --prototype DT-069` exits 0 and `--states history,tokens,glossary,chat` exits 0

A2. The system shall name in the inventory, for each of these screens, the ticket that builds it, and for each administrator view and the on-call view the value `api-only` with the route that serves it, and an entry with neither shall fail the check. → test: docs/design/prototype/check.spec.mjs::a screen with no builder and no api-only route fails

A3. The system shall show on the tokens screen the MCP configuration snippet with the token placeholder, identical in shape to the configuration in `docs/mcp.md`, and the plaintext token only in the state right after creation. → command: `node docs/design/prototype/check.mjs --states tokens --snippet` exits 0

A4. The system shall make every page of this ticket reachable from the navigation of the core prototype, style it only with the token variables and show Ukrainian sample text where document content is displayed. → command: `node docs/design/prototype/check.mjs --links --tokens` exits 0 over the whole prototype

## Test plan

The check script of DT-004 is reused; this ticket adds fixtures for an entry with no builder and for a tokens page that shows the plaintext outside the creation state.

The inventory entries written here are read by DT-048 and DT-082 (their screens and states) and by DT-098 (which screens to open).

## Out of scope

The core screens (DT-004). Application code (DT-048, DT-082). Pages for the administrator views.

## Open questions

- Pages for the administrator views. Default: none in the first version, since the routes and the runbook cover the task; a ticket that builds them would put its id into `built_by` of those entries and add pages under `docs/design/prototype/admin/`.
- Where the chat panel sits. Default: beside the result on wide screens and below it on narrow ones.
