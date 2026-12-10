---
id: DT-001
title: Bootstrap the repository from the upgraded starter so one command starts the stack
status: proposed
priority: P0
size: M
risk: high
epic: EP-00
depends_on: []
owns: [.gitignore, .gitmodules, .dockerignore, README.md, AGENTS.md, CLAUDE.md, docker-compose.yml, compose/**, package.json, pnpm-workspace.yaml, pnpm-lock.yaml, nx.json, tsconfig.base.json, apps/**, packages/config/**, packages/shared-types/**, packages/logger/**, packages/telemetry/**, packages/testing/**, packages/auth/**, tools/submodules/**, tools/footprint/**, docs/evidence/footprint/**, docs/decisions/DT-001.md, docs/prompts/DT-001.md]
must_not_touch: [docs/Stark_Future_SE_Assessment.md, docs/backlog/**, docs/adr/**, PROMPTS.md, DECISIONS.md, tools/gen/**, .github/workflows/**]
---
## Goal

A fresh clone builds and starts with `docker compose up --build`, with no `.env` file and no provider key, whether or not the clone fetched submodules, and the README says what the stack needs from the machine.

## Context

The brief is tested by cloning the repository and running one command, and it asks for a repository "that works anywhere".

This project requires a NestJS backend, a Next.js frontend, an Nx monorepo generated from the author's starter, and pg-boss on PostgreSQL as the queue. The starter is upgraded to the current major versions first, and this project is generated from the upgraded starter; this ticket does not start before the upgraded starter is delivered. The latest versions of packages are used, and DT-006 is the check that proves it. Submodules stay and there will be several (DECISIONS.md, "An existing project handles PDF, attached as a submodule").

The layout after this ticket: `apps/api`, `apps/worker`, `apps/web` as shells that answer health checks, `packages/*` for the core, `services/*` for side containers, one compose fragment per service under `compose/` included by the root `docker-compose.yml`, and `tools/` for scripts. The fragments for services that later tickets add are created here as valid empty fragments, so those tickets fill their own file and leave the root file alone. Each fragment declares the volumes of its own service.

Nothing at build time or at run time reads the content of a submodule: side containers are pulled by image digest, and the diagram tool is a documentation tool. A clone without submodules therefore has to start exactly like a clone with them. The preflight message stays as a guard for a later change that would start reading a submodule.

The generators, the barrels and the conventions that let tickets work side by side are DT-007. The CI pipeline is DT-008. The data access library is Drizzle and the test runner is Vitest (runs in `tools/probes/data-access/` and `tools/probes/test-runner/`, ADR 0005 and ADR 0014); this ticket wires both.

## Acceptance

A1. The system shall ignore `.env` in git and shall contain no secret, default password or real key in the tree. → command: `git check-ignore .env` prints `.env`, and the secret scan command named in `AGENTS.md` exits 0 on the tree

A2. When the repository is cloned with the command the README gives and `docker compose up --build --wait` is run with no `.env` file present, the system shall exit 0 with every service healthy. → command: run both in an empty directory, then `docker compose ps --format json` shows no service outside `healthy`

A3. When the repository is cloned without `--recurse-submodules` and `docker compose up --build --wait` is run, the system shall exit 0 with every service healthy, exactly as in A2. → command: `tools/submodules/plain-clone.sh` exits 0 and prints the same service list as the run of A2

A4. If a build step is given a submodule directory that is empty, then the system shall stop within 10 seconds with a message that names the exact clone and update commands, and the raw message "failed to read dockerfile" shall be absent from the output. → test: tools/submodules/preflight.spec.mjs::an empty submodule directory stops the build with the clone command

A5. While no provider key is configured, the system shall answer the liveness endpoint with 200 and report the provider key as a named degraded check on the readiness endpoint. → command: `curl -fsS localhost:${API_PORT}/healthz/live` returns 200, and `curl -s localhost:${API_PORT}/healthz/ready` names `provider_key` as degraded

A6. The system shall hold one compose fragment per service under `compose/`, each declaring its own volumes, and the root file shall only include fragments, so that filling a fragment changes no other compose file. → command: `docker compose config --quiet` exits 0, and `node tools/submodules/compose-check.mjs` exits 0 after confirming the root file holds include lines only

A7. When `tools/footprint/measure.sh` is run on a clean machine state, the system shall record the peak memory of the running stack, the disk taken by images and volumes and the time of the first build under `docs/evidence/footprint/`, and the README shall state those three numbers equal to the latest recorded run with the machine they were measured on. → command: `tools/footprint/measure.sh --check-readme` exits 0

A8. The system shall contain no machine path and no file that describes another product, and `AGENTS.md` shall hold the commands, the layout and the invariants of this project with `CLAUDE.md` pointing to it. → command: `git grep -n -e "/home/" -e "/Users/" -- . ":!docs/Stark_Future_SE_Assessment.md" ":!docs/backlog"` prints nothing, and `pnpm run check:product` exits 0

## Test plan

A2 and A3 run in CI (DT-008) as a job that clones the pushed commit twice into empty directories, once with submodules and once without. A5 runs against the same stack.

A4 is a test of the preflight script alone on a fixture directory, since no real build step reads a submodule.

`docs/evidence/footprint/` is a durable record with a reader: the `--check-readme` mode of A7 reads the latest run and compares it with the README. The numbers measured here describe the shells; the measurement is repeated on the full stack before submission (DT-098), and the README check is what fails when the two drift apart.

Mutation for A3: make one compose fragment build from a path inside a submodule; the plain-clone run goes red.

Mutation for A4: remove the preflight; the test goes red on the raw message.

Mutation for A7: change one number in the README; the check goes red.

## Must not

Commit a secret, a default password or a real key, in the tree or in any commit of the branch. Copy any internal note, memory file or other product's name from the starter. Add product behaviour: the three applications answer health checks and nothing else. Read submodule content in a build or start step. Mount the Docker socket into any container.

## Out of scope

Product behaviour of any kind. Generators, barrels and `.env.example` (DT-007). CI (DT-008). The decision records (DT-002, DT-005, DT-009, DT-016, DT-019, DT-037). The version freshness check (DT-006). The final README (DT-070): this ticket writes the title, the clone command, the start command and the footprint line.

## Open questions

- Platforms for "works anywhere". Default: images are pinned by multi-platform index digests, CI proves linux/amd64, DT-006 checks that every image has an arm64 manifest, and the README states what was run on arm64. A machine to run arm64 on before submission would turn the statement into a measured one.
- Host ports. Default: every published port is a variable with a default, so a reviewer with a busy port changes one line.
- The memory the README promises. Default: the measured peak plus a quarter; a measured peak above 8 GB would make a lighter compose profile necessary.
