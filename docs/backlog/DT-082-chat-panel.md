---
id: DT-082
title: Add the chat panel to the web interface
status: proposed
priority: P2
size: S
risk: low
epic: EP-04
depends_on: [DT-041, DT-081]
owns: [apps/web/src/chat/**, apps/web/app/chat/**, docs/decisions/DT-082.md, docs/prompts/DT-082.md]
must_not_touch: [apps/api/**]
---
## Goal

On the page of a finished translation the user can type a request for changes, watch the turn run, see which blocks it changed, and download the new revision.

## Context

DECISIONS.md, "Machine translation does the translating, the LLM improves it": the language model improves the text and powers a chat over a finished translation. The backend is DT-081. The panel is built from the chat screen of the prototype (DT-069), whose inventory entry names this ticket as the builder, and adds no element the prototype does not show. The web interface is Next.js.

The panel follows the layout set by DT-041: feature code in `apps/web/src/chat/` and its routes in `apps/web/app/chat/`. It reaches the job page through `apps/web/src/chat/job-panel.tsx`, which the job page of DT-041 discovers, and it declares its screen in `apps/web/src/chat/screens.ts`. No file of DT-041 is edited. It uses only the design tokens of `packages/ui`.

## Acceptance

A1. When a user sends a message on a finished translation, the system shall show the turn as in progress, then show the reply with the list of changed blocks and the refused edits, and offer the new revision for download, and the conversation shall be the same after a page reload. → test: apps/web/src/chat/chat-panel.e2e.spec.ts::a turn shows its changed blocks and survives a reload

A2. If a turn ends with a catalogue error code (`budget_exceeded`, `provider_unavailable`, `provider_timeout`, `provider_quota`, a job that is not finished), then the system shall show the message and the next step that belong to that code, and no code shall produce a generic message. → test: apps/web/src/chat/chat-errors.spec.tsx::every chat error code renders its own message

A3. The system shall render the panel on the job page through the discovered `job-panel.tsx`, with the elements and states of the chat screen in the prototype (empty, in progress, reply with changes, reply with no change, error), using only tokens from `packages/ui`. → test: apps/web/src/chat/chat-panel.stories.spec.tsx::each prototype state has a story, the panel appears on the job page through the slot, and no raw colour value is used

## Test plan

A1 runs in a browser against the API with the fake provider. A2 and A3 are component tests; A3 compares the list of stories with the list of states named in the prototype's chat screen and runs the raw-colour lint on the feature directory.

Model replies are rendered as text. Any Markdown in a reply goes through the same safe renderer as DT-041 (raw HTML off, link scheme allowlist), and A1 includes a reply that contains a script tag.

Mutation for A2: map `budget_exceeded` and `provider_quota` to one shared message; the chat errors test goes red.

## Out of scope

Anything in the API (DT-081). Streaming partial replies. Chat on the history screen (DT-048).

## Open questions

- Where the panel sits. Default: beside the result, as the prototype shows (a layout for phone widths is DT-093, not scheduled); a different placement in the prototype of DT-069 would change it.
- Whether changed blocks are shown as a before and after pair. Default: yes, with the earlier text taken from the previous revision.
