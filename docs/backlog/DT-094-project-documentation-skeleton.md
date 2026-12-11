---
id: DT-094
title: Give every project document one role and check that the roles stay apart
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: [DT-001, DT-002]
owns: [memory/**, docs/README.md, OVERVIEW.md, CONTRACTS.md, .aiignore, tools/docs/**, docs/decisions/DT-094.md, docs/prompts/DT-094.md]
must_not_touch: [README.md, AGENTS.md, docs/adr/**, docs/backlog/**]
---
## Goal

A person or an agent who opens the repository knows which document answers which question, finds each answer in exactly one place, and a check fails when one document starts doing another's job.

## Context

The product has several components with boundaries between them: the API, the worker, the web application, the administrator application, the interface package, the translation engine and the PDF engine. This project requires a fixed set of documents for a product of that shape, each authoritative for one thing.

| Document | Authoritative for | Owner |
| --- | --- | --- |
| `AGENTS.md` (`CLAUDE.md` points to it) | instructions for agents: commands, invariants, routing to the documents below | DT-001 |
| `README.md` | how to build, run, configure, test and troubleshoot | DT-001 starts it, DT-070 completes it |
| `memory/projectBrief.md` | why the product exists, its goals and its invariants, briefly | this ticket |
| `memory/systemPatterns.md` | conventions and structural rules | this ticket |
| `memory/techStack.md` | the stack with versions, generated from the workspace manifests | this ticket |
| `memory/architecture/README.md` | architecture onboarding: what the system is, its components and their boundaries, the life of a job, the invariants, and where the depth is | this ticket |
| `docs/README.md` | an index only: "I want to know X, go to Y" | this ticket |
| `OVERVIEW.md` | a derived digest, regenerated from the documents above and never edited | this ticket |
| `CONTRACTS.md` | the meaning of each contract between components | this ticket |
| `docs/adr/` | one decision and its reason per record, in the MADR template | DT-002 and the record tickets |
| `.gitignore`, `.dockerignore` | what version control and image builds leave out | DT-001 |
| `.aiignore` | what AI tools must not read: secrets, build output, the stores of uploaded files | this ticket |

Which source answers which question is a table too, and `AGENTS.md` links to it in `docs/README.md` without copying it: what the system does now is answered by the code and its tests; what a boundary is expected to do, by its contract; why something was decided, by its ADR; where to go for a topic, by the index; how the system fits together, by the architecture onboarding; what is being worked on, by the backlog. When two of them disagree, neither wins by rank: the disagreement is written down as a finding and resolved.

The memory files hold durable facts. They hold no status, no list of work in progress and no log.

This set of documents is a requirement of this project and ships in the first version, so the ticket runs early, right after DT-001 and DT-002, and the README ticket depends on it. Every file here is written new for this project: DT-001 brings in the workspace without its generated `memory/` folder and without its generated documents under `docs/`, so there is nothing to replace and no earlier content to carry over. The checks of this ticket run in CI through `tools/docs/product-check.mjs`, which `pnpm run check:product` discovers (DT-001 A8, DT-008 A1).

`CONTRACTS.md` lists a boundary only where one component depends on what another means, and each entry points to the specification its provider owns and copies none of it. The boundaries of this product: the REST API as the web and administrator applications consume it (the generated `apps/api/openapi.json`, DT-040 A7); the MCP tool surface as an editor consumes it (the generated tool schemas, DT-042); the intake request both doors pass (DT-045); the job event stream (DT-044); the translation engine behind its adapter (DT-028); the PDF engine's translator bridge (DT-038); the run protocol of the child-process services (DT-059); and the interface package as the two applications consume it (DT-076). Each entry carries the contract's name, provider, consumers, what is guaranteed, the link to the specification, a status (`backed` once code exists, `designed` before), the owning ticket, the date it was last verified and the conformance test. An entry is added in the ticket that builds its boundary; this ticket creates the file, its format and its check, and writes the entries whose providers already exist when it lands.

The brief asks the README for "architecture, the decisions behind it, and a testing guide". The README therefore keeps a short section for each, a few lines that say where the full text is, and the full architecture text lives in `memory/architecture/README.md`. DT-070 writes those sections to that rule.

## Acceptance

A1. The system shall contain `memory/projectBrief.md`, `memory/systemPatterns.md`, `memory/techStack.md` and `memory/architecture/README.md` written for this project, the architecture onboarding with the sections What this system is, Components and boundaries, Seams and modules, Life of a job, Invariants and Where to go for detail, and `memory/techStack.md` equal to what `node tools/docs/tech-stack.mjs` generates from the workspace manifests. → command: `node tools/docs/check.mjs --memory` exits 0, and `node tools/docs/tech-stack.mjs --check` exits 0

A2. The system shall keep `docs/README.md` as an index: tables of a question and a link with one line of description each, among them links to the README, the architecture onboarding, the backlog, `CONTRACTS.md` and the ADR index, and the table of which source answers which question; a link that does not resolve, a paragraph of more than three lines or a fenced command shall fail the check. → test: tools/docs/check.spec.mjs::an index with a dead link, a narrative paragraph or a command block fails, each with its own message

A3. The system shall generate `OVERVIEW.md` from the memory files, `CONTRACTS.md` and the ADR index, with a first line that says it is derived and names the command, and a hand edit of the file shall fail the check. → command: `node tools/docs/overview.mjs --check` exits 0

A4. The system shall keep in `CONTRACTS.md` one entry per boundary listed in Context whose provider exists in the tree, each with every field, a specification link that resolves and a conformance test that exists or the words `none yet` with what is uncovered; an entry that copies more than three lines of its specification, an entry with a missing field, or a contract named in two entries shall fail the check. → test: tools/docs/check.spec.mjs::a contract entry with a missing field, a dead specification link, a copied specification or a duplicate name fails

A5. If the README contains a section on architecture or decisions longer than the stated number of lines, or without a link to the architecture onboarding or the ADR index, or if `AGENTS.md` contains a copy of the routing table in place of a link, or a memory file contains a status word from the list in `tools/docs/roles.json` (among them "in progress", "done this week", "blocked by"), then the system shall fail the check and name the file and the rule. → test: tools/docs/check.spec.mjs::a readme with an architecture essay, a rules file with a copied table and a memory file with a status line each fail

A6. The system shall list in `.aiignore` every path `.gitignore` lists as a secret or as build output, together with the volumes of the file store and the quarantine, and a secret path present in one ignore file and absent from the other shall fail the check. → command: `node tools/docs/check.mjs --ignore-files` exits 0

## Test plan

`tools/docs/check.mjs` runs in CI through the product check (DT-008 A1). Its tests use fixture trees, one per broken role.

`OVERVIEW.md` and `memory/techStack.md` are generated files and nobody edits them. A ticket that changes a memory file, a contract or a manifest runs the generators.

`CONTRACTS.md` is a durable record with readers: `OVERVIEW.md` is built from it, and the check of A4 resolves each entry's specification link and conformance test on every run.

Mutation for A3: edit one sentence of `OVERVIEW.md` by hand; the check goes red.

Mutation for A4: paste the OpenAPI description of one route into its contract entry; the test goes red on the copied specification.

Mutation for A5: remove the line limit from `tools/docs/roles.json`; the fixture README with an architecture essay passes and the test goes red.

## Out of scope

The text of the README (DT-001, DT-070). The ADR template and its checker (DT-002). The rules file for agents (DT-001). The runbook pages for the person on call, which live under `docs/runbook/` and are reached through the index (DT-063). The architecture diagrams (DT-003), which the architecture onboarding links to when they exist.

## Open questions

- How long the README's architecture and decisions sections may be. Default: 25 lines each, enough for the list of components, the two front doors and the pointer; a reviewer who expects the full architecture in the README itself would be the reason to raise it, and the brief's wording is quoted next to the limit.
- Whether `memory/` stays at the root. Default: yes, at the root next to `docs/`, since the rules file routes to it by that path.
