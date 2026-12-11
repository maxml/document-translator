---
id: DT-097
title: Add the glossary screen and the glossary choice to the web interface
status: proposed
priority: P2
size: S
risk: low
epic: EP-04
depends_on: [DT-026, DT-041, DT-076]
owns: [apps/web/src/glossary/**, apps/web/app/glossary/**, packages/ui/src/screens/translator/glossary/**, docs/decisions/DT-097.md, docs/prompts/DT-097.md]
must_not_touch: [apps/api/**, apps/web/src/history/**, apps/web/src/tokens/**]
---
## Goal

A user keeps their own glossary on a screen, sees the system glossary beside it, and chooses on the new translation form which of the two a translation runs with.

## Context

A translation always runs with a glossary: the system one (DT-096), which is the default, or the account's own (DT-026). An account has one glossary of its own, which this screen edits, and the system glossary, which it shows read only. There are no glossaries by topic and no way to choose none.

The choice is a field this ticket adds to the new translation form through the form slot of DT-041 (`apps/web/src/glossary/translate-field.tsx`), with the system glossary selected by default and the account's own offered once it has a term. The value goes into the glossary field of the request. Until this ticket lands the form has no such field and every translation from the web runs with the system glossary.

The screen follows the layout set by DT-041: its own feature directory, its own `nav.ts` and `screens.ts`, and no edit to a file of DT-041. Its screens are components of the interface package with a story per inventory state (DT-076), built from the prototype pages of DT-069 when that ticket shipped and from the inventory entries otherwise. It calls only existing API routes: the routes of DT-026 for the account's own glossary, and `GET /glossary/system` (DT-096 A6) for the terms and the version of the system glossary.

## Acceptance

A1. When a user edits their glossary, the system shall accept terms typed one per line or loaded from a file, in both line forms and with `#` comments, show the parsed terms with their key and form before saving, show the API's specific message with the line numbers for a file that is refused, keep an unsaved draft across a reload, and show the system glossary, read from `GET /glossary/system`, on the same screen with its version and with no control that changes it. → test: apps/web/src/glossary/glossary.e2e.spec.ts::typed and uploaded terms are previewed, saved and reloaded, a refused file shows its lines, a draft survives a reload, and the system glossary tab lists the seeded terms with their version and has no edit control

A2. When a user opens the new translation form, the system shall show the glossary choice with exactly two options, the system glossary selected by default and the account's own disabled with a hint while it has no term, and shall send the chosen value as the glossary field of the request. → test: apps/web/src/glossary/choice.e2e.spec.ts::the form offers two glossaries with the system one selected, an untouched form submits the system glossary, and choosing the account's own submits it

A3. The system shall render the screen and the field with the states of the inventory, show the screen in the navigation through its own `nav.ts`, take every element from `packages/ui`, and have a story for each inventory state it builds. → command: `node tools/ui/inventory-stories.mjs --ticket DT-097` and `node tools/ui/no-local-elements.mjs apps/web` exit 0

## Test plan

End-to-end tests run in a browser against the API with the engine fake, at desktop width.

The draft of a glossary being edited is kept in IndexedDB; A1 reloads the page mid-edit and finds the draft.

Mutation for A2: add a third option "No glossary"; the choice test goes red on the count of options, and the API refuses the value (DT-096 A3).

Mutation for A1: render an edit control on the system glossary tab; the test goes red.

## Out of scope

Any API change (DT-096, DT-026). The history and tokens screens (DT-048). Adding terms to an existing glossary, copying a glossary and proposing terms for the system glossary (DT-084, not scheduled). A mobile layout (DT-093, not scheduled).

## Open questions

- Where the system glossary is shown. Default: a second tab of the glossary screen, read only, with its version.
