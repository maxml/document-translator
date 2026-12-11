---
id: DT-007
title: Generate the shared files and discover modules by convention
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: [DT-001]
owns: [tools/gen/**, docs/design/messages.json, PROMPTS.md, DECISIONS.md, docs/decisions/000-initial.md, docs/prompts/000-initial.md, .env.example, docs/decisions/DT-007.md, docs/prompts/DT-007.md, docs/decisions/.root-sha256, docs/prompts/.root-sha256]
must_not_touch: [apps/**, packages/**]
---
## Goal

Tickets can be worked side by side: a ticket adds a directory or a fragment that follows a convention and runs a generator, and no two tickets edit the same file by hand.

## Context

Several files would otherwise be edited by almost every ticket: the list of environment variables, the registration of modules, and the two documents the brief asks for, PROMPTS.md and DECISIONS.md. This ticket makes each of them the output of a generator. A generated file is regenerated on rebase and is never merged by hand.

This project requires that PROMPTS.md and DECISIONS.md are written from the first day and grow with the work. Both files already exist in the repository root with content. That content becomes the first fragments, unchanged, every heading, numbered case and marker of it, and from here on every ticket writes its own fragments, `docs/decisions/DT-NNN.md` and `docs/prompts/DT-NNN.md`, when it makes a decision or rejects or corrects an AI output. The two root files are assembled from the fragments.

The existing files were written ahead of the code, and a paragraph that is not true yet carries the marker `TODO(placeholder)`. Such a paragraph is replaced without an edit to the first fragment: a ticket's fragment declares the heading it belongs to in its first line (`section:`, the format of the backlog README, where `section: none` keeps a fragment out of the root file) and that it replaces the marked paragraph there, and the generator puts the fragment's content in the place of that paragraph. The root files keep changing until this ticket lands, so no line here pins them to a named commit or a recorded hash. The property is about the moment of landing: the files assembled from the first fragments equal the root files as they are on the branch this ticket lands on at that moment, with nothing lost, and a diff shows it. If the root files change while this ticket is in work, the first fragments are taken again from the newer files before it lands. Every check and generator of this ticket that searches for the marker or writes it builds the string at run time from two parts, so its own source holds no hit for the search of DT-099 A4. Test fixtures follow the same rule: a test that needs a file with a marked paragraph writes it into a temporary directory when it runs, and no file committed under `tools/gen/` contains the marker.

`.env.example` exists too, with a header comment, the provider key and the database users and passwords that DT-001 added as local development values, declared in `packages/config/src/slices/database.ts`, the slice DT-001 wrote in the shape every slice uses. The generator takes the file over: the header comment and the comment of each variable come from the configuration slices, and the first generated file lists the provider key and the database entries, values and local-only comments included, as the existing file does. A value is written only for a variable its slice marks as having a local development value, and the database credentials are the only ones. README.md is written by hand and is no output of a generator; DT-070 updates it.

Discovery conventions, each backed by a generated barrel:

- API feature modules `apps/api/src/<feature>/<feature>.module.ts` and API start-up checks `apps/api/src/<feature>/startup.ts`.
- Worker handlers `apps/worker/src/<name>/handler.ts` and worker start-up hooks `apps/worker/src/<name>/startup.ts`.
- Format adapters `packages/formats/src/adapters/<id>/index.ts`.
- Upload inspectors `packages/<name>/src/inspector.ts`.
- MCP tools `apps/api/src/mcp/tools/<name>.tool.ts`.
- Error catalogue files `packages/shared-types/src/errors/<domain>.ts`, each with a sibling message fragment `packages/shared-types/src/errors/<domain>.messages.json` that gives one message and one next step per code of that domain.
- Intake extension points: source kinds `packages/intake/src/sources/<kind>/`, request fields `packages/intake/src/request-fields/<name>.ts`, output renditions `packages/intake/src/renditions/<name>.ts`.
- Post-engine steps `packages/<name>/src/post-engine-step.ts`, each with a declared order.
- Values of the glossary request field `packages/glossary/src/field-values/<value>.ts` (the registry of DT-096; DT-026 adds a value).
- Web slots: navigation entries `apps/web/src/<feature>/nav.ts`, job page panels `apps/web/src/<feature>/job-panel.tsx` and fields of the new translation form `apps/web/src/<feature>/translate-field.tsx`.
- Interface screens `packages/ui/src/screens/<application>/<screen>/`, each with its stories, which the Storybook of the interface package picks up (DT-076).

The generator knows the conventions; the directories themselves are created by the tickets that own them (the intake points by DT-045, the post-engine port by DT-024, the web slots by DT-041). A per-area configuration file `tools/gen/barrels.config.<area>.json` belongs to the ticket that owns the area.

The table of user-facing messages, `docs/design/messages.json`, is generated too. The prototype (DT-004) and the web interface (DT-041) read it, and tickets that add error codes land long after the prototype, so a hand-kept table would go stale with the first new code. The generator `tools/gen/messages.mjs` assembles the table from the message fragments next to the catalogue files. For a code whose domain file does not exist yet it takes the entry from `docs/design/messages.draft.json`, the hand-written file in which DT-004 drafts the wording of the core screens before any domain ticket has landed. A fragment always wins over a draft entry for the same code, and the output marks each entry with its origin. A ticket that adds a code therefore adds its message in its own fragment and edits no shared file. The check that every code a domain declares has a message in that domain's fragment belongs to the generator (A7) and is passed by the ticket that adds the code, with files that ticket owns. The prototype's own check reads a copy of the table committed when DT-004 lands, so a new code never turns a check red that its ticket cannot fix.

## Acceptance

A1. The system shall generate `.env.example` from the configuration slices in `packages/config/src/slices/`, listing every declared variable with its comment, a value only where the slice marks a local development value, and nothing else, and the generated file shall keep the header comment, the empty `OPENAI_API_KEY` entry and the database entries with their local development values of the file DT-001 leaves, so that a copy of it still starts the stack. → command: `node tools/gen/env-example.mjs --check` exits 0, and exits non-zero after a variable is added to a slice without regenerating; the start of DT-001 A2 runs on the generated file

A2. When a directory or file that follows one of the conventions listed in Context is added and the barrel generator is run, the system shall register it, and no hand-edited file outside the added path shall change, for every convention in the list. → test: tools/gen/barrels.spec.mjs::each convention registers a new entry without editing a shared file

A3. The system shall export start-up hooks and post-engine steps from their barrels in the order each entry declares, and two entries that declare the same order, or an entry that declares none, shall fail generation with both paths named. → test: tools/gen/order.spec.mjs::hooks and steps are ordered by declaration and a tie fails

A4. When a new package is added under `packages/`, the system shall resolve it through workspace dependencies, and only the lock file shall change at the repository root. → test: tools/gen/workspace.spec.mjs::adding a package changes no root file except the lock file

A5. When the documents generator is first run, the system shall move the content of the existing PROMPTS.md and DECISIONS.md into `docs/prompts/000-initial.md` and `docs/decisions/000-initial.md` without changing a byte of it, and when this ticket lands the files assembled from those fragments alone shall equal the two root files as they are at that moment on the branch it lands on, with nothing lost. → command: `node tools/gen/docs.mjs --check-baseline origin/main` exits 0 after assembling from the first fragments alone and printing an empty `git diff --no-index` against `PROMPTS.md` and `DECISIONS.md` read from the given revision

A6. When a fragment `docs/decisions/<name>.md` or `docs/prompts/<name>.md` is added, the system shall place its content under the section the fragment declares, in file name order within the section, a fragment that declares that it replaces the marked paragraph of its section shall take the place of the paragraph carrying `TODO(placeholder)` there, a fragment whose first line is `section: none` shall be left out of the root file, and a fragment other than the two first fragments with no `section:` line, an unknown section, or a replacement where no marked paragraph exists shall fail generation with its path. → test: tools/gen/docs.spec.mjs::a fragment lands in its declared section, a replacing fragment removes the marker and keeps every other byte of the section, a `section: none` fragment changes no root file, and a fragment without the line and one with an unknown section fail, each on a fixture the test writes at run time; and `git grep -n -F "TODO(placeholder)" -- tools/gen` prints nothing

A7. If a generated file was edited by hand or is stale, then the system shall exit non-zero from one command that runs every generator in check mode and shall name the file; that command shall include the generator of `docs/design/messages.json`, which builds the table from the `<domain>.messages.json` fragments and the draft file, and shall fail and name the code when a code of an existing catalogue file has no entry in its own domain's fragment or a fragment names a code its catalogue file does not define. → command: `node tools/gen/all.mjs --check` exits 0 on the tree, exits non-zero after one character of DECISIONS.md is changed by hand, and exits non-zero on the fixture tree `tools/gen/fixtures/code-without-message/`, in which a code was added to a catalogue file with no fragment entry

A8. When every generator is run twice in a row, or on a copy of the tree whose files were created in another order, the system shall produce identical output. → test: tools/gen/determinism.spec.mjs::generation is stable across runs and file creation order

## Test plan

The generator tests copy the repository to a temporary directory, add a fixture entry for each convention, run the generator and compare `git status` with the expected list.

The fragments are durable records with a reader: the assembler reads every fragment, and the completeness checks of DT-071 read the assembled files. A5 pins the starting point, so the first run can be shown to have lost nothing.

Mutation for A2: register one convention by a hand-kept list; the barrels test goes red on the fixture entry of that convention.

Mutation for A5: let the assembler normalise trailing whitespace; the baseline check goes red with the diff. Second mutation: change a sentence of a root file on the target branch after the first fragments were taken; the baseline check goes red until the fragments are taken again.

Mutation for A6: let a replacing fragment drop the whole section in place of the marked paragraph; the replacement test goes red on the lost bytes. Second mutation: commit the marked fixture as a file under `tools/gen/fixtures/`; the grep of A6 prints it and the line goes red.

Mutation for A7: skip the documents generator in `all.mjs`; the hand-edit run stays at exit 0 and the command check goes red.

Mutation for A7, the messages: let a draft entry satisfy a code whose catalogue file exists; the fixture run stays at exit 0 and the command check goes red.

`docs/design/messages.json` is a durable record with two readers: DT-004, which commits a copy of it for its prototype check when it lands, and the error message test of DT-041 A3, which reads the current file. The generator's own test asserts that a fragment entry replaces the draft entry for the same code and that the output is byte-stable (A8).

## Out of scope

The directories and ports behind each convention (their owning tickets). What the fragments say (every ticket for its own; DT-071 for completeness). CI wiring of the check command (DT-008).

## Open questions

- Sections of the two documents. Default: the second-level headings the two files have today; a new section needs a change to the generator's list, so a section cannot appear by a typo.
- Whether a ticket with nothing to record must still add fragments. Default: the decision fragment `docs/decisions/DT-NNN.md` is mandatory, `section: none` and one line when there is nothing to record, because the checks that wait for a ticket read that file as the sign that it has landed; the prompt fragment is optional, and DT-071 lists the tickets that added none.
