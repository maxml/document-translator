---
id: DT-048
title: Add history and tokens screens to the web interface
status: proposed
priority: P2
size: M
risk: low
epic: EP-05
depends_on: [DT-041, DT-049, DT-066, DT-076]
owns: [apps/web/src/history/**, apps/web/app/history/**, apps/web/src/tokens/**, apps/web/app/tokens/**, packages/ui/src/screens/translator/history/**, packages/ui/src/screens/translator/tokens/**, docs/decisions/DT-048.md, docs/prompts/DT-048.md]
must_not_touch: [apps/api/**, apps/web/src/glossary/**]
---
## Goal

A user can find earlier translations page by page and download them again, and can create the token that connects their editor to the MCP server with the instructions beside it.

## Context

The brief lists "translation history" among the ideas, and its MCP test starts from the README alone, where a token is needed first. The token can also be created with one command (DT-066), so these screens are a convenience and the MCP recipe does not depend on them.

Every screen exists first as a prototype, and these are built from their prototype screens (DT-069 when it shipped, and the inventory entries of DT-004 otherwise), whose inventory entries name this ticket as the builder. The web interface is Next.js. The MCP door is authorized with the personal access tokens of DT-049 (DECISIONS.md, "A personal access token for MCP clients, no OAuth").

History is paginated. The list route is paginated (DT-040 A8), and the screen shows one page with the total, the position and the controls to move.

Access tokens exist for the MCP door, and the page says so. It describes how to connect to the MCP server: the configuration for an editor and the three verification steps, in the same words as the README section, which both take from `docs/mcp.md` (DT-066).

Neither screen depends on a glossary. The glossary screen and the glossary choice on the form are DT-097, a ticket of their own, so that cutting the account's glossary does not take the history and the tokens page with it.

The screens follow the layout set by DT-041: one directory per feature under `apps/web/src/` and its routes under `apps/web/app/`. Each feature adds its own `nav.ts`, which the navigation of DT-041 discovers, and its own `screens.ts`, which declares the inventory screens it built. No file of DT-041 is edited. The screens are components of the interface package with a story per inventory state (DT-076); the application defines no element. The screens call only existing API routes.

## Acceptance

A1. When a user opens the history screen, the system shall list one page of that account's jobs newest first with source name or video id, languages, state and time, show the total number of jobs, the range shown and controls for the next and the previous page and the page size, offer the download for a `succeeded` job, and show the specific error message for a `failed` job; the next control shall be inactive on the last page and the previous one on the first. → test: apps/web/src/history/history.e2e.spec.ts::with a page size of 20, 137 seeded jobs are walked page by page while one job is added between two pages, each of the 137 is shown once, the seventh and last page shows 121 to 137 of 138 with next inactive, and a failed job shows its specific message

A2. When a user creates a token on the tokens screen, the system shall show the plaintext once with a copy control, state that the token connects an editor to the MCP server, show how to connect with the configuration for Claude Code and Cursor with the server address filled in and the three verification steps, equal in text to the section of `docs/mcp.md` the README shows, and after a reload show only the token's name, prefix, expiry and last use. → test: apps/web/src/tokens/tokens.e2e.spec.ts::the plaintext is shown once, and the configuration and the three steps equal the tagged section of docs/mcp.md

A3. When a user revokes a token, the system shall ask for confirmation, mark the token as revoked in the list, and a call with that token shall then be refused. → test: apps/web/src/tokens/tokens.e2e.spec.ts::a revoked token is refused on its next call

A4. The system shall render each screen with the states of its prototype screen, shall show each in the navigation through its own `nav.ts`, shall declare each in its feature's `screens.ts`, shall take every element from `packages/ui`, and shall have a story for each inventory state it builds. → command: `node tools/ui/inventory-stories.mjs --ticket DT-048` and `node tools/ui/no-local-elements.mjs apps/web` exit 0, and `pnpm nx run web:screens --json` lists the two screens

A5. If the session's account is blocked or signed out while one of these screens is open, then the system shall show the message for that code on the next request and keep no token plaintext in browser storage. → test: apps/web/src/tokens/session.e2e.spec.ts::a blocked account sees the block message and storage holds no token

## Test plan

End-to-end tests run in a browser against the API with the engine fake, at desktop width. A2 compares the rendered configuration and steps with the tagged blocks of `docs/mcp.md`, the same blocks the README check of DT-070 compares, so the page, the README and the recipe cannot drift apart.

A1 seeds 137 jobs, walks them at the default page size of 20 and adds one job while the walk is between two pages. The walk still shows each of the 137 once, in seven pages. The added job is newer than the page the walk is on, so the cursor never reaches it: the range counts the jobs of the walk, 121 to 137 on the last page, and the total is the 138 the account now has.

Token plaintext is held in memory only.

Mutation for A1: load every job and cut the list in the browser; the test goes red on the number of jobs the list request returned.

Mutation for A2: persist the plaintext to `sessionStorage` and read it back when the screen loads; the tokens test goes red after the reload step, where the plaintext is shown a second time.

Mutation for A5: write the created token to browser storage; the session test goes red.

## Out of scope

Any API change (DT-040, DT-049). The glossary screen and the glossary choice on the form (DT-097). The chat panel (DT-082). The administrator application (DT-077). A mobile layout (DT-093, not scheduled). Side-by-side preview.

## Open questions

- Whether history shows the replacements list of the glossary per job. Default: the history list links to the job's result screen, which already shows the glossary, its version and the replacements (DT-041 A4, from the route of DT-096 A6); the list itself repeats none of it.
- Page sizes of history. Default: 20 per page, with 50 and 100 offered, inside the range the list route allows (DT-040 A8).
