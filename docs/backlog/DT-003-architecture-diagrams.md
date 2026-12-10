---
id: DT-003
title: Add architecture diagrams rendered with archify
status: proposed
priority: P2
size: S
risk: low
epic: EP-00
depends_on: [DT-001, DT-002]
owns: [tools/archify, tools/archify-render.sh, docs/architecture/**, .gitmodules, pnpm-workspace.yaml]
must_not_touch: [docker-compose.yml]
---
## Goal

The README can show the architecture, the job lifecycle and the data model as diagrams that are checked against a schema and re-rendered with one command.

## Context

archify (https://github.com/tt-a1i/archify, MIT) turns a typed JSON description into a standalone HTML diagram. It is a documentation tool, so it is the one place a submodule is safe: the stack must build and run without it.

GitHub does not render the HTML files inline, so each diagram also needs a Mermaid copy in `docs/architecture/README.md`.

## Acceptance

A1. `tools/archify` is a submodule over https, pinned to a release tag. → command: `git submodule status` shows the pinned commit

A2. `docker compose up --build --wait` succeeds on a clone made without `--recurse-submodules`. → command: clone without submodules, run it, exit code 0

A3. `tools/archify-render.sh --check` validates every diagram JSON and exits non-zero on an invalid one. → test: break one JSON file, the command fails

A4. `docs/architecture/` holds three diagrams as JSON and rendered HTML: system architecture, job and chunk lifecycle, data model.

A5. No rendered artifact contains an absolute local path. → command: grep for `/home/` under `docs/architecture/` returns nothing

A6. `pnpm install --frozen-lockfile` passes with the submodule checked out. → command: run it

## Out of scope

Generating diagrams from code or from the database catalog.
