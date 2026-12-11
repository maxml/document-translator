---
id: DT-041
title: Build the web interface for upload or link, progress, specific errors and download
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-004, DT-037, DT-040, DT-044, DT-046, DT-074, DT-076, DT-080, DT-096]
owns: [apps/web/**, packages/ui/src/screens/translator/**, docs/decisions/DT-041.md, docs/prompts/DT-041.md]
must_not_touch: [apps/api/**, packages/ui/src/tokens/**]
---
## Goal

A person who runs one channel in several languages signs in, gives a file or a YouTube link and a target language, watches the translation advance, and downloads the result or reads exactly why it failed.

## Context

The brief asks for a web interface that accepts a PDF and returns a translated one, branded for Stark, "with clear feedback while a translation is in flight" and "graceful, specific error handling". Its test procedure says: "Upload a PDF, get a translated PDF back."

The frontend is Next.js (ADR 0006, recorded by DT-037).

Every screen is drawn first as a prototype next to the design document (DT-004), with an inventory file `docs/design/screens.json` that names, for each screen, the ticket that builds it (`built_by`). This ticket builds the screens whose `built_by` is DT-041 and each matches its prototype in fields, states and order. The prototype is the donor of what a screen shows and no part of the application: nothing here imports from it.

Every element comes from the interface package. A screen is a component under `packages/ui/src/screens/translator/` with a story for each of its inventory states, shown in the Storybook service (DT-076), and `apps/web` holds routes, data fetching and the wiring of screens to the API. The application defines no element of its own, and the check of DT-076 A2 fails the first one.

This ticket takes `apps/web` over from DT-001, which created it as the generated shell. The shell's root layout with its `<html>` and `<body>`, its stylesheet and its styling configuration are replaced here: the root layout returns `RootDocument` and imports the stylesheet of the package, and the only styling configuration left is the one-line PostCSS file that re-exports the package's (DT-076 A2). Until this ticket lands the element check of DT-076 reports the tree as pending; from the commit that adds `docs/decisions/DT-041.md` it judges the tree in CI, so A6 must pass before that file is added.

The input is a file or a YouTube link. On the form the source language field is on the left and the target language field on the right. The source language is optional: when it is left empty the service detects the language, and the interface shows what was chosen (DECISIONS.md, "The user names the source language, detection is the fallback"). The form shows no limit of the account; limits are on the Settings screen (DT-079), and a limit the user hits is named in its error message. The header of the screen carries the upgrade button, a component of the interface package that is present and inert in this version (DT-079 A2).

The improvement stage is visible. While it runs, the job screen shows it as a stage of its own with the number of flagged blocks and how many are handled (the event of DT-080 A6), and the result lists each improved block with the engine's translation, the improved translation and the reason it was flagged, read from `GET /jobs/:id/improvements`.

The glossary is visible too. Every translation runs with a glossary (DT-096), and the result names the glossary and the version the job ran with and lists the words it replaced, each as the word that was and the word it became, read from `GET /jobs/:id/glossary` (DT-096 A6). A job with no replacement shows the glossary and the version and says that nothing was replaced.

The interface talks only to the REST API (DT-040) and the event stream (DT-044). It holds no translation logic.

Layout rule set by this ticket for every later interface ticket: one directory per feature under `apps/web/src/<feature>/` with its routes under `apps/web/app/<feature>/`. Features of this ticket: `auth`, `translate`, `job`. Colours, type and spacing come from the tokens in `packages/ui` (DT-046).

Three slots let later tickets add to the interface without editing a file of this ticket. The navigation lists every `apps/web/src/<feature>/nav.ts` it discovers, the job page renders every `apps/web/src/<feature>/job-panel.tsx` it discovers under the result, and the new translation form renders every `apps/web/src/<feature>/translate-field.tsx` it discovers after the language fields and adds its value to the request. The history and tokens screens (DT-048), the glossary screen with the glossary choice on the form (DT-097), the Settings screen (DT-079) and the chat panel (DT-082) arrive that way.

The file input accepts every type the format registry lists, PDF included. The end-to-end test of this ticket uploads a Markdown file, because the PDF path lands later; the brief's own step, a PDF through the browser, is proven by DT-075 as soon as that path exists.

Until DT-032 lands, a YouTube link is answered by the API with `unsupported_type`, and the interface shows that message like any other.

## Acceptance

A1. The system shall offer register, sign in and sign out screens and a new translation screen with a file input, a YouTube link input, an optional source language on the left with the required target language to its right, the inert upgrade button and no limit value, and every screen whose `built_by` in `docs/design/screens.json` is DT-041 shall exist in the built interface with the fields, states and order of its prototype screen, shall be declared in a `screens.ts` file of the feature that renders it, and shall have a story in the interface package for each of its inventory states. → test: apps/web/e2e/screens.spec.ts::every inventory screen built by this ticket has its fields and states in the built interface, and on the new translation screen the bounding box of the source language field lies wholly to the left of the bounding box of the target language field, on one row; and `node tools/ui/inventory-stories.mjs --ticket DT-041` exits 0

A2. When a translation is running, the system shall show state, units done and total from the event stream, the stage and part fields when the event carries them, and while the improvement stage runs that stage by name with how many blocks are handled and, when the event carries it, the number of flagged blocks (a PDF job has no total while it runs and shows the handled number alone), fall back to polling the status resource when the stream cannot be held, and show the same progress after a page reload and after a restart of the API during the job. → test: apps/web/e2e/progress.spec.ts::progress survives a reload and an API restart, and apps/web/src/job/progress.spec.tsx::an event with stage and part shows both, an event without them shows neither, an improvement event with a total shows the stage with handled of flagged, and one without a total shows the handled number alone

A3. If the API answers with a problem, then the system shall show the message and the next step that belong to that error code, for every code in the catalogue, and no code shall render a generic message. → test: apps/web/src/job/error-messages.spec.ts::every catalogue code has its own message and next step

A4. When a job succeeds, the system shall offer the translated file for download and show the source language used and whether it was given or detected, the blocks that kept their source text or were not improved, each with its occurrence count when the status resource carries one, the number of blocks improved by the model, for each improved block the engine's translation, the improved translation and the reason it was flagged, read in pages from the improvements route (DT-080 A6), the glossary and the version the job ran with and every replacement as the word that was and the word it became, read from the job's glossary route (DT-096 A6), and the low-confidence flag and the weak language pair warning when the status resource carries them. → test: apps/web/e2e/result.spec.ts::the result shows the download, the language origin, the flagged blocks, the improved count, each improved block with its before, after and reason, the system glossary with its version and the replacement the fixture's planted term produces, and both warnings

A5. Where a Markdown preview is shown, the system shall render it with raw HTML off, no plugins and a link scheme allowlist of http, https and mailto, through one preview component. → test: apps/web/src/job/preview.spec.ts::the hostile Markdown corpus renders zero active elements, zero handlers and zero links outside the allowlist

A6. The system shall take every element and every screen from `packages/ui` and every colour, font and radius from its tokens: a file under `apps/web` that renders an intrinsic element, declares a style or holds a raw colour value shall fail the check, and no file of the application or the package shall import from the prototype. → command: `pnpm nx lint web` exits 0 and exits non-zero on a fixture file with a raw hex colour, and `node tools/ui/no-local-elements.mjs apps/web` and `node tools/ui/prototype-is-a-donor.mjs` exit 0

A7. When a Markdown file is uploaded through the browser with an empty source language, the system shall carry the person from sign in to a downloaded Markdown file with the stand-in's translation, and the file input shall offer every type the format registry lists, PDF included. → test: apps/web/e2e/upload.spec.ts::a Markdown file is translated through the browser end to end and the file input offers the registry's types

A8. The system shall place each feature in `apps/web/src/<feature>/` with routes in `apps/web/app/<feature>/`, shall render every discovered `nav.ts` entry, every discovered `job-panel.tsx` and every discovered `translate-field.tsx` without an edit to a file of another feature, and an import from one feature into another feature's internals shall fail lint. → command: `pnpm nx lint web` exits 0 and exits non-zero on a fixture that imports across features, and test: apps/web/src/slots.spec.ts::a fixture feature appears in the navigation, on the job page and as a field of the form whose value reaches the request after the barrel generator ran

## Test plan

Component tests run with the API mocked at the HTTP boundary, on the test runner the web application was generated with, whose name is in `AGENTS.md` (DT-001 A8); a test is named here by its file and its test name, and `pnpm nx test web` runs them, so no line depends on a flag of one runner. Browser tests run with Playwright against the compose stack with the engine stand-in of DT-074 and the fake model provider, at desktop width. The result test uploads a fixture of this ticket's own, `apps/web/e2e/fixtures/result.md` (listed in `docs/sample-paths/DT-041.json` when it holds Ukrainian text). It holds one block of the kind the detectors of DT-080 flag, so the improvement stage runs and leaves a record for the result to show, and one form of the seeded system glossary of DT-096 in a wrong case, which the stand-in passes through unchanged, so the correction leaves one replacement for the result to list.

A1 reads `docs/design/screens.json`, takes the screens whose `built_by` is this ticket, and fails when one of them has no built counterpart or is not declared in a discovered `apps/web/src/<feature>/screens.ts`. Whether a screen is built is therefore computed from those files and never written into the inventory, so interface tickets that work at the same time share no file; `pnpm nx run web:screens --json` prints the built list, and DT-098 reads it. Screens built by other tickets and entries marked as having no screen are not this ticket's to satisfy, and the test prints how many it skipped and why.

A2 drops the stream connection, reloads the page, and restarts the API container between two events.

A3 walks the generated error catalogue and reads the message and next step of each code from the generated `docs/design/messages.json` (DT-007 A7), so a code added by a later ticket arrives with its message fragment and needs no edit here.

A5 uses the corpus of script tags, event handler attributes, `javascript:`, `data:`, `vbscript:` and `file:` links and iframes. The preview component is the only place Markdown is rendered, asserted by a lint rule on the renderer import.

A7 compares the downloaded file with the stand-in's expected translation of the fixture, block by block. The same test file is extended by DT-075 with the PDF case.

Mutation for A1: delete the sign out screen; the screens test goes red on that inventory entry. Second mutation: keep the order of the two language fields in the markup and reverse the row with a style; the screens test goes red on the bounding boxes.

The root layout of the application renders `RootDocument` from the interface package, which holds the `<html>` and `<body>` elements the framework requires, so no file of the application renders an intrinsic element (DT-076 A2).

Mutation for A2: remove the polling fallback; the progress test goes red when the stream is blocked.

Mutation for A2, the event fields: drop the stage and part from the progress component; the component test goes red on the event that carries them. DT-075 A2 relies on this component for a PDF job.

Mutation for A3: map two codes to one shared message; the catalogue walk goes red.

Mutation for A4: show the improved translation in both columns of an improved block; the result test goes red on the engine's translation. Second mutation: drop the replacements list from the result screen; the result test goes red on the planted term.

Mutation for A6: render a `<button>` in a page file of the application; the element check goes red and names the file.

Mutation for A5: turn raw HTML on in the preview component; the corpus test goes red.

Mutation for A7: restrict the file input to Markdown types; the upload test goes red on the list of offered types.

## Must not

Render user or document content as HTML by any path other than the preview component. Store a session token where script can read it. Show a generic failure message. Call any backend except the REST API and the event stream. Ship a Stark logo file: the name is text (see DT-046). Build a screen that the prototype inventory does not contain. Edit the inventory. Define an element in the application. Import from the prototype. Show a limit of the account before the user has hit it. Link to the administrator application.

## Out of scope

History and token screens (DT-048). The glossary screen and the glossary choice on the form (DT-097). The Settings screen (DT-079). The chat panel (DT-082). Design tokens, fonts and base components (DT-046). The Storybook service and its checks (DT-076). The prototype (DT-004, DT-069). The administrator application (DT-077). A mobile layout (DT-093, not scheduled).

## Open questions

- Whether a preview of the translated Markdown is in the first version. Default: yes, as a read-only preview under the download, because A5 makes it safe and it shows the flagged blocks in place.
- Interface language. Default: English only, with Cyrillic covered by the font so document text and names display correctly.
- Whether several files can be dropped at once. Default: one file per job, as in DT-045.