---
id: DT-098
title: Run the brief's test procedure on a fresh clone
status: proposed
priority: P0
size: M
risk: high
epic: EP-08
depends_on: [DT-001, DT-002, DT-004, DT-005, DT-007, DT-008, DT-012, DT-013, DT-014, DT-015, DT-016, DT-017, DT-018, DT-019, DT-020, DT-021, DT-022, DT-023, DT-024, DT-027, DT-028, DT-029, DT-030, DT-031, DT-036, DT-037, DT-038, DT-039, DT-040, DT-041, DT-042, DT-043, DT-044, DT-045, DT-046, DT-047, DT-049, DT-050, DT-054, DT-055, DT-057, DT-058, DT-059, DT-060, DT-061, DT-063, DT-064, DT-065, DT-066, DT-067, DT-068, DT-070, DT-071, DT-072, DT-073, DT-074, DT-075, DT-076, DT-078, DT-080, DT-094, DT-095, DT-096]
owns: [docs/audit/procedure/**, docs/decisions/DT-098.md, docs/prompts/DT-098.md]
must_not_touch: [apps/**, packages/**, services/**, README.md]
---
## Goal

The steps the brief says its reviewers will take are taken first by us, in order, on a clone made in an empty directory with the README's command, and every step leaves a transcript that the final audit can read.

## Context

The brief lists its procedure under "How We Test": clone fresh, `docker compose up --build`, upload a PDF and get a translated PDF back, configure the MCP server from the README alone and translate a document without the web interface, restart the stack in the middle of a translation, feed it a corrupt file, a huge file and an unsupported type, and go through the features the README describes. "Before Submitting" adds: the test suite passes, no secrets are committed, `.env.example` is provided.

Each product ticket proves its own part with its own tests. This ticket adds no product code. It proves that the parts hold together when a stranger follows the README, which is the only thing the reviewers will do.

The front matter lists the tickets of the first list of the cut line in the backlog index, which this ticket cannot run without. Runs after, when they ship: every other scheduled ticket (DT-003, DT-006, DT-009, DT-011, DT-026, DT-032, DT-048, DT-051, DT-052, DT-053, DT-056, DT-062, DT-069, DT-077, DT-079, DT-081, DT-082, DT-097). The procedure reads the list of cut tickets written by DT-071 (`tools/docs-check/cuts.json`) and changes as follows. With DT-052 cut, A5 submits three cases and no antivirus test file, and with DT-053 cut and DT-052 shipped it records that the file was refused and the account not blocked. With DT-032 cut, A6 runs no link feature, because the README lists none. With DT-048, DT-069, DT-077, DT-079, DT-081, DT-082 or DT-097 cut, A8 opens the screens that `built_by` marks as built, the others are listed as cut, and the final inventory check passes because each cut ticket is recorded in `docs/design/screens.cut.json` (DT-076 A3). A cut ticket whose feature is still described in the README fails A6, which is the purpose of that step. With DT-006 cut, the version check of A7 is reported as not run.

The procedure is run from a fresh clone and never from a working copy, so a file that exists only in a working copy cannot make a step pass. A step that fails is a finding: it goes back as a ticket and the procedure is run again from a new clone.

## Acceptance

A1. When the repository is cloned into an empty directory with the README's clone command, `.env.example` is copied to `.env` with no edit beyond the provider key, and `docker compose up --build` is run, the system shall start, and a second clone made without submodules shall start in the same way. → command: `docs/audit/procedure/run.sh start` exits 0 and saves the transcripts of both clones under `docs/audit/procedure/start/`

A2. When a PDF is uploaded through the web interface in a browser, the system shall return a translated PDF that opens, and when the Markdown sample of the system glossary (`packages/glossary/samples/terms.md`, DT-096 A6) is uploaded in the same way, the system shall return a translated Markdown file, and the result screen and `GET /jobs/:id/glossary` shall name the glossary `system` with its version and list at least one replacement whose form is in the seed. → command: `docs/audit/procedure/run.sh formats` exits 0, saves a screenshot of each result and both output files under `docs/audit/procedure/formats/`, and prints the glossary, its version and the count of replacements of the Markdown job, which is at least 1

A3. When the MCP server is configured in a clean profile of Claude Code and in Cursor from the README alone, starting with the token step, the system shall translate a document end to end through MCP with the web interface closed. → command: `docs/audit/procedure/run.sh mcp` exits 0 after the transcript of each editor session is saved under `docs/audit/procedure/mcp/` and each contains a job id in the state `succeeded`

A4. When the stack is stopped with `docker compose kill` while a translation is running and started again, the system shall finish the job or fail it with a specific reason, the ledger shall show no call settled twice, the output shall be well formed, and no process and no `runs` row of the earlier run shall remain. → command: `docs/audit/procedure/run.sh restart` exits 0 for a Markdown job and for a PDF job and saves both transcripts

A5. When a corrupt file, an oversized file, a file of an unsupported type and, when the scanner shipped, the standard antivirus test file are each submitted through the web interface with every inspector healthy, the system shall show a specific error for each, and the transcript shall record the state of the account after the antivirus test file and the README step that lifts a block. → command: `docs/audit/procedure/run.sh edge-cases` exits 0 and prints each case with its error code, four cases with the scanner and three without

A6. When every command in `tools/readme/features.json` is run, the system shall behave as the README describes for each feature, and the count of features run and failed shall be saved. → command: `docs/audit/procedure/run.sh features` exits 0 and prints the count of features run with zero failed

A7. While no provider key is in the environment, the system shall pass its test suite, a secret scanner over the full history shall report nothing, `.env.example` shall exist with `.env` ignored, the version check shall exit 0 with a recorded reason for every pin behind the registry, and the record of the real provider run of DT-068 shall be present. → command: `docs/audit/procedure/run.sh hygiene` exits 0 and saves the output of the suite, the scanner and `node tools/versions/check.mjs` under `docs/audit/procedure/hygiene/`

A8. When every screen of `docs/design/screens.json` that the interface declares as built is opened in the running application, the system shall show it with colours and typefaces from the design tokens only, with no generic error message, and with the fields and states of its prototype screen, and a screenshot of each shall be saved; every state of the inventory shall have a story in the Storybook service or belong to a ticket recorded as cut, with no ticket left pending. → command: `docs/audit/procedure/run.sh screens` exits 0 and prints one screenshot per built screen and zero differences, and `node tools/ui/inventory-stories.mjs --final` exits 0

## Test plan

`docs/audit/procedure/run.sh` clones into a temporary directory, runs one named step and writes its transcript. Steps A2, A3 and A8 need a browser or an editor and are driven by hand with the script recording what was done; the other steps are unattended. The script stops containers through compose by service name and searches for no process.

A3 uses the editor releases current on the day of the run and records their versions in the transcript. A4 reuses the scripts of DT-047, DT-073 and DT-065 against the fresh clone and adds nothing of its own to their assertions.

A8 reads the inventory of DT-004 and DT-069 and the built list printed by `pnpm nx run web:screens --json` (DT-041), skips entries marked as having no screen, and reports as a finding any inventory screen with a builder ticket that is scheduled and no built declaration. A7 runs the suite with the network guard on, so a test that reaches the provider fails.

Mutation for A1: add a build step that reads a file from a submodule in the temporary copy; the start step goes red on the clone made without submodules.

Mutation for A2: remove the glossary step from the registered post-engine steps in the temporary copy; the formats step goes red on a count of zero replacements.

Mutation for A4: use the ledger mutation patch of DT-047 on the temporary copy; the restart step goes red on a repeated call.

## Must not

Run a step from a working copy. Change product code, tests or the README to make a step pass. Mark a step passed without a saved transcript. Store a provider key, a token or a session cookie in a transcript.

## Out of scope

The compliance table, the verdict and making the repository public (DT-099). Fixing what a step finds.

## Open questions

- Which editor clients are run in A3. Default: Claude Code and Cursor, both in a clean profile, because the brief names them; a third client is run only if one of the two cannot be installed on the day.
- Whether the PDF restart in A4 uses the real PDF engine. Default: yes, with the three-page sample, since the stand-in cannot show what the real engine leaves behind.
