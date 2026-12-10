---
id: DT-041
title: Build the web interface for upload or link, progress, specific errors and download
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-004, DT-037, DT-040, DT-044, DT-046, DT-074]
owns: [apps/web/**, docs/decisions/DT-041.md, docs/prompts/DT-041.md]
must_not_touch: [apps/api/**, packages/ui/src/tokens/**]
---
## Goal

A person who runs one channel in several languages signs in, gives a file or a YouTube link and a target language, watches the translation advance, and downloads the result or reads exactly why it failed.

## Context

The brief asks for a web interface that accepts a PDF and returns a translated one, branded for Stark, "with clear feedback while a translation is in flight" and "graceful, specific error handling". Its test procedure says: "Upload a PDF, get a translated PDF back."

The frontend is Next.js (ADR 0006, recorded by DT-037).

Every screen is drawn first as a prototype next to the design document (DT-004), with an inventory file `docs/design/screens.json` that names, for each screen, the ticket that builds it (`built_by`) and its status. This ticket builds the screens whose `built_by` is DT-041 and each matches its prototype in fields, states and order.

The input is a file or a YouTube link. The form has an optional source language field. When it is left empty the service detects the language, and the interface shows what was chosen (DECISIONS.md, "The user names the source language, detection is the fallback").

The interface talks only to the REST API (DT-040) and the event stream (DT-044). It holds no translation logic.

Layout rule set by this ticket for every later interface ticket: one directory per feature under `apps/web/src/<feature>/` with its routes under `apps/web/app/<feature>/`. Features of this ticket: `auth`, `translate`, `job`. Colours, type and spacing come from the tokens in `packages/ui` (DT-046).

Two slots let later tickets add to the interface without editing a file of this ticket. The navigation lists every `apps/web/src/<feature>/nav.ts` it discovers, and the job page renders every `apps/web/src/<feature>/job-panel.tsx` it discovers under the result. The history, tokens and glossary screens (DT-048) and the chat panel (DT-082) arrive that way.

The file input accepts every type the format registry lists, PDF included. The end-to-end test of this ticket uploads a Markdown file, because the PDF path lands later; the brief's own step, a PDF through the browser, is proven by DT-075 as soon as that path exists.

Until DT-032 lands, a YouTube link is answered by the API with `unsupported_type`, and the interface shows that message like any other.

## Acceptance

A1. The system shall offer register, sign in and sign out screens and a new translation screen with a file input, a YouTube link input, a required target language and an optional source language, and every screen whose `built_by` in `docs/design/screens.json` is DT-041 shall exist in the built interface with the fields, states and order of its prototype screen and shall be declared in a `screens.ts` file of the feature that renders it. → test: apps/web/e2e/screens.spec.ts::every inventory screen built by this ticket has its fields and states in the built interface

A2. When a translation is running, the system shall show state, units done and total from the event stream, and the stage and part fields when the event carries them, fall back to polling the status resource when the stream cannot be held, and show the same progress after a page reload and after a restart of the API during the job. → test: apps/web/e2e/progress.spec.ts::progress survives a reload and an API restart, and apps/web/src/job/progress.spec.tsx::an event with stage and part shows both and an event without them shows neither

A3. If the API answers with a problem, then the system shall show the message and the next step that belong to that error code, for every code in the catalogue, and no code shall render a generic message. → test: apps/web/src/job/error-messages.spec.ts::every catalogue code has its own message and next step

A4. When a job succeeds, the system shall offer the translated file for download and show the source language used and whether it was given or detected, the blocks that kept their source text or were not improved, each with its occurrence count when the status resource carries one, the number of blocks improved by the model, and the low-confidence flag and the weak language pair warning when the status resource carries them. → test: apps/web/e2e/result.spec.ts::the result shows the download, the language origin, the flagged blocks, the improved count and both warnings

A5. Where a Markdown preview is shown, the system shall render it with raw HTML off, no plugins and a link scheme allowlist of http, https and mailto, through one preview component. → test: apps/web/src/job/preview.spec.ts::the hostile Markdown corpus renders zero active elements, zero handlers and zero links outside the allowlist

A6. The system shall take every colour, font and radius from the tokens of `packages/ui`, and a raw colour value in `apps/web` shall fail lint. → command: `pnpm nx lint web` exits 0, and exits non-zero on a fixture file with a raw hex colour

A7. When a Markdown file is uploaded through the browser with an empty source language, the system shall carry the person from sign in to a downloaded Markdown file with the stand-in's translation, and the file input shall offer every type the format registry lists, PDF included. → test: apps/web/e2e/upload.spec.ts::a Markdown file is translated through the browser end to end and the file input offers the registry's types

A8. The system shall place each feature in `apps/web/src/<feature>/` with routes in `apps/web/app/<feature>/`, shall render every discovered `nav.ts` entry and every discovered `job-panel.tsx` without an edit to a file of another feature, and an import from one feature into another feature's internals shall fail lint. → command: `pnpm nx lint web` exits 0 and exits non-zero on a fixture that imports across features, and `pnpm nx test web --testPathPattern slots` passes with a fixture feature that appears in the navigation and on the job page after the barrel generator ran

## Test plan

Component tests run with the API mocked at the HTTP boundary. Browser tests run with Playwright against the compose stack with the engine stand-in of DT-074.

A1 reads `docs/design/screens.json`, takes the screens whose `built_by` is this ticket, and fails when one of them has no built counterpart or is not declared in a discovered `apps/web/src/<feature>/screens.ts`. Whether a screen is built is therefore computed from those files and never written into the inventory, so interface tickets that work at the same time share no file; `pnpm nx run web:screens --json` prints the built list, and DT-098 reads it. Screens built by other tickets and entries marked as having no screen are not this ticket's to satisfy, and the test prints how many it skipped and why.

A2 drops the stream connection, reloads the page, and restarts the API container between two events.

A3 walks the generated error catalogue and reads the message and next step of each code from the generated `docs/design/messages.json` (DT-007 A7), so a code added by a later ticket arrives with its message fragment and needs no edit here.

A5 uses the corpus of script tags, event handler attributes, `javascript:`, `data:`, `vbscript:` and `file:` links and iframes. The preview component is the only place Markdown is rendered, asserted by a lint rule on the renderer import.

A7 compares the downloaded file with the stand-in's expected translation of the fixture, block by block. The same test file is extended by DT-075 with the PDF case.

Mutation for A1: delete the sign out screen; the screens test goes red on that inventory entry.

Mutation for A2: remove the polling fallback; the progress test goes red when the stream is blocked.

Mutation for A2, the event fields: drop the stage and part from the progress component; the component test goes red on the event that carries them. DT-075 A2 relies on this component for a PDF job.

Mutation for A3: map two codes to one shared message; the catalogue walk goes red.

Mutation for A5: turn raw HTML on in the preview component; the corpus test goes red.

Mutation for A7: restrict the file input to Markdown types; the upload test goes red on the list of offered types.

## Must not

Render user or document content as HTML by any path other than the preview component. Store a session token where script can read it. Show a generic failure message. Call any backend except the REST API and the event stream. Ship a Stark logo file: the name is text (see DT-046). Build a screen that the prototype inventory does not contain. Edit the inventory.

## Out of scope

History, token and glossary screens (DT-048). The chat panel (DT-082). Design tokens and fonts (DT-046). The prototype (DT-004, DT-069). Administrator and on-call views, which are API routes with no screen.

## Open questions

- Whether a preview of the translated Markdown is in the first version. Default: yes, as a read-only preview under the download, because A5 makes it safe and it shows the flagged blocks in place.
- Interface language. Default: English only, with Cyrillic covered by the font so document text and names display correctly.
- Whether several files can be dropped at once. Default: one file per job, as in DT-045.