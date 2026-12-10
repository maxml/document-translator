---
id: DT-001
title: Bootstrap the repository skeleton
status: proposed
priority: P0
size: M
risk: low
epic: EP-00
depends_on: []
owns: [.gitignore, .env.example, README.md, AGENTS.md, CLAUDE.md, memory/**, docs/README.md, docs/status.md, docker-compose.yml, package.json, pnpm-workspace.yaml, apps/**, packages/**, .github/workflows/**]
must_not_touch: [docs/Stark_Future_SE_Assessment.md]
---
## Goal

A fresh clone builds and starts with `docker compose up --build`, and an agent or a new engineer can find the rules of the project without asking anyone.

## Context

The assessment is tested by cloning the repository and running one command. A reviewer will most likely clone without `--recurse-submodules`, so nothing the stack needs at build time or run time may live in a submodule.

Order of work: secrets and ignore files first, then the memory files, then the agent rules file, then code.

## Acceptance

A1. The first commit of this ticket adds `.gitignore` with `.env` in it, and `.env.example` lists every variable the stack reads. → command: `git check-ignore .env` prints `.env`

A2. `docker compose up --build --wait` on a clone made without submodules exits 0 and every service reports healthy. → command: run it in a clean directory, then `docker compose ps` shows no service outside `healthy`

A3. The stack starts with no `.env` file present and the API answers its liveness endpoint. A missing provider key is reported by the readiness endpoint as a named degraded check. → command: `curl -fsS localhost:<port>/healthz/live` returns 200

A4. `AGENTS.md` holds the commands, layout and invariants of this project, `CLAUDE.md` points to it, and neither names a tool, path or tracker outside this repository. → command: a grep for `/home/` and for other project names over tracked files returns nothing

A5. `memory/projectBrief.md` and `memory/systemPatterns.md` exist and state the goal, the stack, three things the code must never do and three standards it follows.

A6. `docs/README.md` is an index that routes a reader to the brief, the ADRs, the backlog and the status file.

A7. CI runs lint, type check and the unit tests on every push, with no provider key configured. → command: the workflow run on the bootstrap commit is green

## Out of scope

Any product behaviour. The services may be empty shells that only answer health checks.

## Open questions

- Whether the skeleton is generated from an existing monorepo starter or written by hand. Depends on DT-002.
