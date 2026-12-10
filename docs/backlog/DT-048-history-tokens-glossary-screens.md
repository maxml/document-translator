---
id: DT-048
title: Add history, tokens and glossary screens to the web interface
status: proposed
priority: P2
size: M
risk: low
epic: EP-05
depends_on: [DT-026, DT-041, DT-049]
owns: [apps/web/src/history/**, apps/web/app/history/**, apps/web/src/tokens/**, apps/web/app/tokens/**, apps/web/src/glossary/**, apps/web/app/glossary/**, docs/decisions/DT-048.md, docs/prompts/DT-048.md]
must_not_touch: [apps/api/**]
---
## Goal

A user can find earlier translations and download them again, create the token that connects their editor to the MCP server, and keep their table of correct terms, all from the web interface.

## Context

The brief lists "translation history" and glossary enforcement among the ideas, and its MCP test starts from the README alone, where a token is needed first. The token can also be created with one command (DT-066), so these screens are a convenience and the MCP recipe does not depend on them.

Every screen exists first as a prototype, and these three are built from their prototype screens (DT-069), whose inventory entries name this ticket as the builder. The web interface is Next.js. The glossary screen edits the table of correct terms that DT-026 defines. The MCP door is authorized with the personal access tokens of DT-049 (DECISIONS.md, "Accounts in the first version").

The screens follow the layout set by DT-041: one directory per feature under `apps/web/src/` and its routes under `apps/web/app/`. Each feature adds its own `nav.ts`, which the navigation of DT-041 discovers, and its own `screens.ts`, which declares the inventory screens it built. No file of DT-041 is edited. The screens call only existing API routes and use only tokens from `packages/ui`.

## Acceptance

A1. When a user opens the history screen, the system shall list that account's jobs newest first with source name or video id, languages, state and time, offer the download for a `succeeded` job, and show the specific error message for a `failed` job. → test: apps/web/src/history/history.e2e.spec.ts::jobs are listed newest first with download and specific errors

A2. When a user creates a token on the tokens screen, the system shall show the plaintext once with a copy control, show beside it the configuration snippets for Claude Code and Cursor with the server address filled in, and after a reload show only the token's name, prefix, expiry and last use. → test: apps/web/src/tokens/tokens.e2e.spec.ts::the plaintext is shown once and the snippet matches docs/mcp.md

A3. When a user revokes a token, the system shall ask for confirmation, mark the token as revoked in the list, and a call with that token shall then be refused. → test: apps/web/src/tokens/tokens.e2e.spec.ts::a revoked token is refused on its next call

A4. When a user edits the glossary screen, the system shall accept terms typed one per line or loaded from a file with `#` comments, show the parsed terms before saving, and show the API's specific message for a file that is refused. → test: apps/web/src/glossary/glossary.e2e.spec.ts::typed and uploaded terms are previewed, saved and reloaded

A5. The system shall render each of the three screens with the elements and states of its prototype screen (empty, loading, filled, error) using only tokens from `packages/ui`, shall show each in the navigation through its own `nav.ts`, and shall declare each in its feature's `screens.ts`. → test: apps/web/src/history/screens.stories.spec.tsx::each prototype state of the three screens has a story, each screen is in the navigation and the built list, and no raw colour value is used

A6. If the session's account is blocked or signed out while one of these screens is open, then the system shall show the message for that code on the next request and keep no token plaintext in browser storage. → test: apps/web/src/tokens/session.e2e.spec.ts::a blocked account sees the block message and storage holds no token

## Test plan

End-to-end tests run in a browser against the API with the engine fake. A2 compares the rendered snippets with the configuration blocks of `docs/mcp.md` so the two cannot drift. A5 is a component test that compares the list of stories with the states named in the prototype for these screens and runs the raw-colour lint on the three feature directories.

State that must survive a reload (drafts of a glossary being edited) is kept in IndexedDB; A4 reloads the page mid-edit and finds the draft. Token plaintext is held in memory only.

Mutation for A2: keep the plaintext in component state across navigation; the tokens test goes red after the reload step.

Mutation for A6: write the created token to browser storage; the session test goes red.

## Out of scope

Any API change (DT-040, DT-049, DT-026). The chat panel (DT-082). Administrator screens for blocked accounts (DT-053 exposes routes; the inventory marks them as having no screen). Side-by-side preview.

## Open questions

- Whether history shows the replacements list of the glossary per job. Default: yes, on the job's detail view, since DT-026 puts it in the status resource.
- Pagination of history. Default: 20 per page, newest first.
- Whether the glossary screen holds one table per account or several named tables. Default: several named tables, one selectable per job, following the default of DT-026.
