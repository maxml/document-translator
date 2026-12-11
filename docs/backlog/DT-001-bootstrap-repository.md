---
id: DT-001
title: Bootstrap the repository so one command starts the stack
status: proposed
priority: P0
size: M
risk: high
epic: EP-00
depends_on: []
owns: [.gitignore, .gitmodules, .dockerignore, README.md, AGENTS.md, CLAUDE.md, docker-compose.yml, compose/**, package.json, pnpm-workspace.yaml, pnpm-lock.yaml, nx.json, tsconfig.base.json, apps/**, packages/config/**, packages/shared-types/**, packages/logger/**, packages/telemetry/**, packages/testing/**, packages/auth/**, tools/submodules/**, tools/workspace/**, tools/footprint/**, docs/evidence/footprint/**, docs/decisions/DT-001.md, docs/prompts/DT-001.md]
must_not_touch: [docs/Stark_Future_SE_Assessment.md, docs/backlog/**, docs/adr/**, PROMPTS.md, DECISIONS.md, tools/gen/**, .github/workflows/**]
---
## Goal

A fresh clone builds and starts with `docker compose up --build`, with no `.env` file and no provider key, whether or not the clone fetched submodules, and the README says what the stack needs from the machine.

## Context

The brief is tested by cloning the repository and running one command, and it asks for a repository "that works anywhere".

This project requires a NestJS backend, a Next.js frontend, an Nx monorepo and pg-boss on PostgreSQL as the queue. The workspace this ticket starts from was generated once, before this ticket, and that is the whole relation to where it came from: the repository holds no dependency on that source, no remote, no path, no generator and no instruction to fetch it. A document may say that the workspace this project began from already ships something; it gives no name and no detail of how that other project works (the rule is judged sentence by sentence in DT-099 A6). The latest versions of packages are used, and DT-006 is the check that proves it.

This ticket has a precondition, and A4 checks it before anything else is done: the generated workspace arrives with Prisma 7.x, NestJS 12, Next.js 16 and TypeScript 6.0.x, and without the queue option, so the tree has no Redis and no BullMQ. Bringing the workspace to those versions happens before it reaches this repository. A workspace below any of them is a stop: the ticket reports the versions it found and changes nothing. Submodules stay and there will be several (DECISIONS.md, "An existing project handles PDF, attached as a submodule").

The generated workspace arrives with an `AGENTS.md`, a `CLAUDE.md`, a `memory/` folder and a `docs/` folder whose content describes another product. None of that content stays. This ticket replaces what it owns: it writes `AGENTS.md` and `CLAUDE.md` for this project. The generated `memory/` folder and the generated documents under `docs/` are left out when the workspace is brought in: they are never committed, so no commit of this repository holds another product's documents, and this ticket creates no file under either path. DT-094 owns those paths and writes this project's documents there new; until it lands, `AGENTS.md` routes only to documents that exist. The check of A8 covers the two files of this ticket and the absence of the others. `AGENTS.md` is the one file whose text an agent treats as instruction: it holds the commands, the invariants and the routing to the other documents, and it copies no table from them.

Everything in the repository is written in English. Ukrainian appears only as sample document content: in fixtures, in sample documents and in the sample text a screen or a prototype page shows. A8 checks it over every tracked file, with the paths that may hold sample content listed in `tools/workspace/sample-paths.json`.

The layout after this ticket: `apps/api`, `apps/worker`, `apps/web` as shells that answer health checks, `packages/*` for the core, `services/*` for side containers, one compose fragment per service under `compose/` included by the root `docker-compose.yml`, and `tools/` for scripts. The fragments for services that later tickets add are created here as valid empty fragments, so those tickets fill their own file and leave the root file alone. Each fragment declares the volumes of its own service.

Nothing at build time or at run time reads the content of a submodule: side containers are pulled by image digest, and the diagram tool is a documentation tool. A clone without submodules therefore has to start exactly like a clone with them. The preflight message stays as a guard for a later change that would start reading a submodule.

The generators, the barrels and the conventions that let tickets work side by side are DT-007. The CI pipeline is DT-008.

The stack is what the generated workspace already ships and wires, kept as it comes: the Fastify adapter under NestJS (`@nestjs/platform-fastify`, ADR 0001), Prisma at the latest stable 7.x for data access (ADR 0005), Jest for the API, the worker and the packages (ADR 0014), and TypeScript 6.0.x (the reason for that pin is in ADR 0014 and DT-006 A5). The web application keeps the test runner the generated workspace gives it; this ticket writes its name into `AGENTS.md`, and the tickets name web tests by file and test name with the command `pnpm nx test web`. pg-boss is this project's own addition and arrives with DT-021.

Two more applications are generated here as shells and filled by their own tickets: `apps/admin`, the administrator application (DT-077), and the Storybook service (DT-076). Their compose fragments, `compose/admin.yml` and `compose/storybook.yml`, are among the fragments this ticket creates as shells; the Storybook configuration and the sample stories the workspace ships inside the web application are left as they arrive, and DT-076, which owns those paths from then on, moves the configuration into the interface package and deletes the samples. Every fragment declares a `healthcheck` and a `health.probe` label for its service, a shell included, so the one list of DT-063 A8 has a row for each from the start.

## Acceptance

A1. The system shall ignore `.env` in git and shall contain no secret, default password or real key in the tree. → command: `git check-ignore .env` prints `.env`, and the secret scan command named in `AGENTS.md` exits 0 on the tree

A2. When the repository is cloned with the command the README gives and `docker compose up --build --wait` is run with no `.env` file present, the system shall exit 0 with every service healthy. → command: run both in an empty directory, then `docker compose ps --format json` shows no service outside `healthy`

A3. When the repository is cloned without `--recurse-submodules` and `docker compose up --build --wait` is run, the system shall exit 0 with every service healthy, exactly as in A2; and if a build step is given a submodule directory that is empty, then the system shall stop within 10 seconds with a message that names the exact clone and update commands, with the raw message "failed to read dockerfile" absent from the output. → command: `tools/submodules/plain-clone.sh` exits 0 and prints the same service list as the run of A2; and test: tools/submodules/preflight.spec.mjs::an empty submodule directory stops the build with the clone command

A4. The system shall be on Prisma 7.x, NestJS 12, Next.js 16 and TypeScript 6.0.x, and shall hold no dependency on `bullmq`, `redis` or `ioredis` in any manifest or in the lock file and no Redis service in any compose fragment; if the workspace this ticket is given is below one of those versions, then the ticket shall stop with the versions found and change no file. → command: `node tools/workspace/check.mjs` exits 0 and prints the four resolved versions and `queue option: off`, and exits non-zero on a fixture manifest with Prisma 6 and on one that lists `bullmq`

A5. While no provider key is configured, the system shall answer the liveness endpoint with 200 and report the provider key as a named degraded check on the readiness endpoint. → command: `curl -fsS localhost:${API_PORT}/healthz/live` returns 200, and `curl -s localhost:${API_PORT}/healthz/ready` names `provider_key` as degraded

A6. The system shall hold one compose fragment per service under `compose/`, each declaring its own volumes, a `healthcheck` and a `health.probe` label for its service, and the root file shall only include fragments, so that filling a fragment changes no other compose file. → command: `docker compose config --quiet` exits 0, and `node tools/submodules/compose-check.mjs` exits 0 after confirming the root file holds include lines only and every service has a health check and the label

A7. When `tools/footprint/measure.sh` is run on a clean machine state, the system shall record the peak memory of the running stack, the disk taken by images and volumes and the time of the first build under `docs/evidence/footprint/`, and the README shall state those three numbers equal to the latest recorded run with the machine they were measured on. → command: `tools/footprint/measure.sh --check-readme` exits 0

A8. The system shall contain no machine path, no reference to where the workspace came from (no dependency, remote, submodule, path or generator configuration), no content carried over in `AGENTS.md` or `CLAUDE.md`, no file under `memory/` or `docs/` that came with the generated workspace, in the commit of this ticket or in any commit before it, and no Cyrillic character outside the paths listed as sample content; `AGENTS.md` shall hold the commands, the invariants, the name of the web application's test runner and the routing to the documents of this project that exist, with `CLAUDE.md` pointing to it. → command: `git grep -n -e "/home/" -e "/Users/" -- . ":!docs/Stark_Future_SE_Assessment.md" ":!docs/backlog"` prints nothing, and `pnpm run check:product` exits 0 after finding no remote, submodule or dependency outside the declared ones, no package scope in any manifest other than this project's own and the public ones it installs, no generator configuration file, and no Cyrillic outside `tools/workspace/sample-paths.json`, and `node tools/workspace/check.mjs --documents` exits 0 after reading `git log --diff-filter=A --name-only --format= -- memory docs` and finding that every path ever added there is the assessment file or matches the `owns` list of a ticket in `docs/backlog/`, and that no path under `memory/` was added before DT-094

## Test plan

A2 and A3 run in CI (DT-008) as a job that clones the pushed commit twice into empty directories, once with submodules and once without. A5 runs against the same stack.

The preflight case of A3 is a test of the preflight script alone on a fixture directory, since no real build step reads a submodule.

A4 is run first. It reads the resolved versions from the lock file, so a range in a manifest that resolves to an older major fails it.

`docs/evidence/footprint/` is a durable record with a reader: the `--check-readme` mode of A7 reads the latest run and compares it with the README. The numbers measured here describe the shells; the measurement is repeated on the full stack before submission (DT-098), and the README check is what fails when the two drift apart.

Mutation for A3: make one compose fragment build from a path inside a submodule; the plain-clone run goes red.

Second mutation for A3: remove the preflight; the test goes red on the raw message.

Mutation for A4: add `ioredis` to one package manifest; the workspace check goes red and names the manifest.

`check:product` names no other project. It works from what this repository declares (its own package scope, its remotes, its submodules, its sample paths) and fails on anything outside that, so no list of private names is kept in the tree. The same command is the place where later tickets add product-wide checks by convention: it runs every `tools/*/product-check.mjs` it discovers.

Mutation for A7: change one number in the README; the check goes red.

Mutation for A8: add a Ukrainian sentence to a comment in `apps/api`; `check:product` goes red and names the file and the line. Second mutation: add a package of a foreign scope to a manifest; it goes red and names the scope. Third mutation: commit a file `docs/guide.md` that no ticket owns; the documents check goes red and names the path.

## Must not

Commit a secret, a default password or a real key, in the tree or in any commit of the branch. Keep in `AGENTS.md` or `CLAUDE.md` any note or other product's name that came with the generated workspace. Give the name or the address of where the workspace came from, link to it or tell a reader to fetch it anywhere in the repository. Commit the generated `memory/` folder or the generated documents under `docs/`, or create a file under those paths, which DT-094 owns. Upgrade a major version inside this ticket. Add product behaviour: the three applications answer health checks and nothing else. Read submodule content in a build or start step. Mount the Docker socket into any container.

## Out of scope

Product behaviour of any kind. Generators, barrels and `.env.example` (DT-007). CI (DT-008). The decision records (DT-002, DT-005, DT-009, DT-016, DT-019, DT-037). The version freshness check (DT-006). The final README (DT-070): the README, `.gitignore` and `.env.example` exist already, and this ticket updates the README's clone command, start command and footprint line to what it built and removes the `TODO(placeholder)` markers on those parts, and extends `.gitignore`.

## Open questions

- Platforms for "works anywhere". Default: images are pinned by multi-platform index digests, CI proves linux/amd64, DT-006 checks that every image has an arm64 manifest, and the README states what was run on arm64. A machine to run arm64 on before submission would turn the statement into a measured one.
- Host ports. Default: every published port is a variable with a default, so a reviewer with a busy port changes one line.
- The memory the README promises. Default: the measured peak plus a quarter; a measured peak above 8 GB would make a lighter compose profile necessary.
