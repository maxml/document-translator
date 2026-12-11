---
id: DT-003
title: Add architecture diagrams rendered with archify
status: proposed
priority: P2
size: M
risk: low
epic: EP-00
depends_on: [DT-001, DT-002]
owns: [tools/archify, tools/archify-render.sh, docs/architecture/**, docs/decisions/DT-003.md, docs/prompts/DT-003.md]
must_not_touch: [docker-compose.yml, compose/**, .gitmodules]
---
## Goal

The README can show the system, the life of a job and the data model as diagrams that are validated against a schema and re-rendered with one command.

## Context

The brief asks for the architecture in the README and weighs "data model and API design" and "two front doors onto one core". A reviewer should see both doors, the one core, the queue, the ledger and the side containers in one picture before reading code.

archify (https://github.com/tt-a1i/archify, MIT) turns a typed JSON description into a standalone HTML diagram. Submodules stay in this project (DECISIONS.md, "An existing project handles PDF, attached as a submodule"), and this tool is one of them. It is a documentation tool, so the stack builds and runs without its content. DT-001 registers the entry `tools/archify` in `.gitmodules` at the tool's latest release tag; this ticket owns the directory, moves the pinned commit when it needs to, and does not edit `.gitmodules`.

GitHub does not render the HTML files inline, so each diagram also has a Mermaid copy in `docs/architecture/README.md`.

## Acceptance

A1. The system shall pin the diagram tool as a submodule over https at a release tag. → command: `git submodule status tools/archify` shows the commit of the tag named in `docs/architecture/README.md`

A2. If a diagram description is invalid, then the system shall exit non-zero and name the file. → test: tools/archify-render.sh --check fails on a broken copy of one JSON file and passes on the tree

A3. The system shall hold four diagrams as JSON, rendered HTML and Mermaid: the system with both doors on one core, the job and unit lifecycle with the ledger events, the upload quarantine states, and the data model. → command: `tools/archify-render.sh --check` exits 0 and lists four diagrams

A4. When a state, a table or a service named in a diagram does not exist in the code (job states and upload states in `packages/shared-types`, tables in the schema, services in the compose files), the system shall fail the consistency check and name it; a kind of name whose source file does not exist yet (the state files and the schema arrive with DT-020, DT-045 and DT-050) shall be printed as not yet compared and shall not fail, so the check compares the compose services from the day this ticket lands and each other kind from the day its source exists. → test: tools/archify-render.sh --consistency fails on a fixture tree where a state name in a diagram differs from the state file, passes with the kind printed as not yet compared on a fixture tree without that file, and exits 0 on the tree

A5. The system shall keep rendered artifacts free of `file:` addresses, and package installation shall pass with the submodule checked out. → command: `git grep -n "file://" -- docs/architecture` prints nothing, and `pnpm install --frozen-lockfile` exits 0

## Test plan

A4 is the reader test for the diagrams as a durable description: it reads the names from the code and compares them with the names in the diagram JSON, so a diagram cannot quietly describe an earlier design. Paths of the author's machine in the rendered files are judged with every other file by the final audit (DT-099 A5).

Mutation for A2: break one JSON description in a temporary copy; the check goes red and names the file.

Mutation for A4: let the check skip a kind whose source file exists; the fixture with the changed state name passes and the test goes red.

## Out of scope

Generating diagrams from code. Screens and flows of the user interface (DT-004).

## Open questions

- The diagrams describe the design in the tickets until the code exists. Default: the first version is drawn from the backlog, the consistency check of A4 compares each kind of name from the day its source file exists, with no switch to turn, and the final procedure run (DT-098) runs it.
