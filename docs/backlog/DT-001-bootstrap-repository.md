---
id: DT-001
title: Bootstrap the repository so one command starts the stack
status: proposed
priority: P0
size: M
risk: high
epic: EP-00
depends_on: []
owns: [.gitignore, .gitmodules, .dockerignore, .env.example, docs/sample-paths/DT-001.json, README.md, AGENTS.md, CLAUDE.md, docker-compose.yml, compose/**, vendor/pdf-engine, tools/archify, package.json, pnpm-workspace.yaml, pnpm-lock.yaml, nx.json, tsconfig.base.json, apps/**, packages/config/**, packages/shared-types/**, packages/logger/**, packages/telemetry/**, packages/testing/**, packages/auth/**, tools/submodules/**, tools/workspace/**, tools/footprint/**, docs/evidence/footprint/**, docs/decisions/DT-001.md, docs/prompts/DT-001.md]
must_not_touch: [docs/Stark_Future_SE_Assessment.md, docs/backlog/**, docs/adr/**, PROMPTS.md, DECISIONS.md, tools/gen/**, .github/workflows/**]
---
## Goal

A fresh clone builds and starts with `docker compose up --build`, with or without `cp .env.example .env` before it, with no provider key, whether or not the clone fetched submodules, and the README says what the stack needs from the machine.

## Context

The brief is tested by cloning the repository and running one command, and it asks for a repository "that works anywhere".

This project requires a NestJS backend, a Next.js frontend, an Nx monorepo and pg-boss on PostgreSQL as the queue. The workspace this ticket starts from was generated once, before this ticket, and that is the whole relation to where it came from: the repository holds no dependency on that source, no remote, no path, no generator and no instruction to fetch it. A document may say that the workspace this project began from already ships something, at the level of detail the first fragments carry; it gives no private name of that source (the rule is judged sentence by sentence in DT-099 A6).

This ticket has a precondition, and A4 checks it before anything else is done: the generated workspace arrives with Prisma 7.x, NestJS 12, Next.js 16 and TypeScript 6.0.x, and without the queue option, so the tree has no Redis and no BullMQ.

Submodules stay (DECISIONS.md, "An existing project handles PDF, attached as a submodule"), and there are two. This ticket registers both in `.gitmodules` over https: `vendor/pdf-engine`, the source of the PDF engine at the tag of pdf2zh-next 2.10.2 (ADR 0023), and `tools/archify`, the diagram tool at its latest release tag. A third entry fails A8. DT-030 and DT-003 own the two directories and later move only the pinned commit; neither edits `.gitmodules`.

Credentials. The database needs a password, and no compose file may hold one or a default for one. `.env.example` carries the users and passwords of the database (its superuser and the roles `migrator` and `app` of DT-020) as local development values, each marked as local only, and an empty `OPENAI_API_KEY`. Each compose fragment that needs a variable loads `.env.example` first and `.env` after it when present, so `docker compose up --build` starts on a fresh clone with or without the copy, and a value in `.env` wins. The documented start keeps `cp .env.example .env` before it, because the provider key goes into `.env`. This ticket creates `packages/config/src/slices/` with the shape every slice uses (per variable: name, comment, parser and an optional local development value) and `slices/database.ts`, which declares the database credentials with their local values and the empty `OPENAI_API_KEY`. The PostgreSQL fragment creates `migrator` and `app` with their passwords at first start, and the API and the worker get the `app` credentials from the same two files; DT-020 grants the privileges. With the provider key empty the stack starts and a translation completes without the improvement stage, which reports the missing key (DT-080 A5). DT-007 takes the file over with its generator.

The generated workspace arrives with an `AGENTS.md`, a `CLAUDE.md`, a `memory/` folder and a `docs/` folder whose content describes another product. None of that content stays. This ticket replaces what it owns: it writes `AGENTS.md` and `CLAUDE.md` for this project. The generated `memory/` folder and the generated documents under `docs/` are left out when the workspace is brought in: they are never committed, and this ticket creates nothing under `memory/` and, under `docs/`, only its own fragments and evidence. DT-094 owns the project documents and writes them new; until it lands, `AGENTS.md` routes only to documents that exist, and DT-094 then takes `AGENTS.md` over to add the routing to what it wrote. `AGENTS.md` copies no table from the documents it routes to.

Everything in the repository is written in English. Text in another language appears only as sample document content: in fixtures, in sample documents, in the output of a run and in the sample text a screen or a prototype page shows. One rule says where it may live: under a path listed in a fragment `docs/sample-paths/DT-NNN.json`, one file per ticket that commits such text, listing paths inside that ticket's own files. This ticket creates the directory with its own fragment, which lists the two paths that exist before any ticket, `docs/backlog/` and the assessment file. A8 checks every tracked file against the fragments. No directory name is exempt, and the check reads the files git classifies as text.

The layout after this ticket: `apps/api`, `apps/worker`, `apps/web` as shells that answer health checks, `packages/*` for the core, `services/*` for side containers, one compose fragment per service under `compose/` included by the root `docker-compose.yml`, and `tools/` for scripts, which the workspace globs (`apps/*`, `packages/*`) leave out, so a submodule or a probe folder there never enters `pnpm install`. The fragments for services that later tickets add are created here as valid empty fragments. One of them is no empty fragment: `compose/migrate.yml` holds a placeholder service that exits 0, labelled `one-shot`, and the API and the worker wait for it to complete successfully, in their own fragments, which stay this ticket's; DT-020 takes `compose/migrate.yml` over and replaces the placeholder's image and command with the real migration step. Each fragment declares the volumes of its own service, and a fragment may declare volumes and no service. This ticket owns these shells until the takeover rule of the backlog README passes a path on; its checks still run over the path afterwards.

Every service a fragment declares carries a compose `healthcheck` and a label `health.probe`, and the grammar of the label is defined here, in `tools/submodules/compose-check.mjs`, because this ticket creates every fragment. The value has one of three forms: an HTTP address on the internal network that answers 200 when the service is healthy; `check:<name>`, for a service whose health is a named readiness check of the API; or `one-shot`, for a service that runs once and exits, which must then be a dependency of the API with the condition that it completed successfully. The check runs through `check:product` from this ticket on, so a later ticket that fills a fragment learns of a missing or malformed label in its own change. What reads the labels is DT-063 A8.

Nothing at build time or at run time reads the content of a submodule: side containers are pulled by image digest, and the diagram tool is a documentation tool. A clone without submodules therefore has to start exactly like a clone with them.

The stack is what the generated workspace already ships and wires, kept as it comes: the Fastify adapter under NestJS (`@nestjs/platform-fastify`, ADR 0001), Prisma at the latest stable 7.x for data access (ADR 0005), Jest for the API, the worker and the packages (ADR 0014), and TypeScript 6.0.x (the reason for that pin is in ADR 0014 and DT-006 A5); the one thing changed is the Jest transformer where it type-checks (A4). The web application keeps the test runner the generated workspace gives it; this ticket writes its name into `AGENTS.md`.

Two more shells are created here with their fragments `compose/admin.yml` and `compose/storybook.yml`: `apps/admin`, the administrator application (DT-077), and the Storybook service (DT-076); the Storybook configuration and the sample stories inside the web application are left as they arrive for DT-076, which moves the one and deletes the other.

## Acceptance

A1. The system shall ignore `.env` in git and shall contain no secret and no real key in the tree; the only passwords in the tree shall be the local development values of the database in `.env.example`, each marked as local only, and no compose file shall hold a password literal or a default for a credential variable. → command: `git check-ignore .env` prints `.env`, the secret scan command named in `AGENTS.md` exits 0 on the tree, and `node tools/submodules/compose-check.mjs` exits non-zero on a fixture fragment with a password literal and on one that gives a credential variable a default

A2. When the repository is cloned with the command the README gives and `docker compose up --build --wait` is run, once with `.env.example` copied to `.env` unchanged and once with no `.env`, the system shall exit 0 both times with every service healthy or, for the one-shot service, completed. → command: run the commands in an empty directory in both variants; after each, `docker compose ps --all --format json` shows no service outside `healthy` and the one-shot service exited with code 0

A3. When the repository is cloned without `--recurse-submodules`, `.env.example` is copied to `.env` and `docker compose up --build --wait` is run, the system shall exit 0 with every service healthy, exactly as in A2; and if a build step is given a submodule directory that is empty, then the system shall stop within 10 seconds with a message that names the exact clone and update commands, with the raw message "failed to read dockerfile" absent from the output. → command: `tools/submodules/plain-clone.sh` exits 0 and prints the same service list as the run of A2; and test: tools/submodules/preflight.spec.mjs::an empty submodule directory stops the build with the clone command

A4. The system shall be on Prisma 7.x, NestJS 12, Next.js 16 and TypeScript 6.0.x, shall run the tests of `api`, `worker` and every project under `packages/` on Jest with a transformer that does no type-check (`@swc/jest`, or ts-jest with `isolatedModules`) and with `--experimental-vm-modules` set in the test target, shall check types with `tsc --noEmit` as a target of its own, shall pin the istanbul coverage provider and keep in `packages/testing` a canary file whose one uncalled function coverage must report uncovered, shall hold no queue library other than `pg-boss` (none at all until DT-021 adds it) and no dependency on `bullmq`, `redis` or `ioredis` in the root manifest, the manifests of projects under `apps/` and `packages/` or the root lock file, and no Redis service in any compose fragment; a probe folder under `tools/probes/` is judged by the entry gate and the research index only; if the workspace this ticket is given is below one of those versions, then the ticket shall stop with the versions found and change no file. → command: `node tools/workspace/check.mjs` exits 0 and prints the four resolved versions, the test runner and transformer of every project, the queue libraries found and `queue option: off`, and exits non-zero on a fixture manifest with Prisma 6, on one that lists `bullmq`, on a fixture package whose test target runs another runner or type-checks in its transformer, and on a fixture manifest with a second queue library; and `pnpm nx run testing:coverage-canary` exits 0 after coverage reports the canary's function uncovered

A5. While no provider key is configured, the system shall answer the liveness endpoint with 200 and report the provider key as a named degraded check on the readiness endpoint. → command: `curl -fsS localhost:${API_PORT}/healthz/live` returns 200, and `curl -s localhost:${API_PORT}/healthz/ready` names `provider_key` as degraded

A6. The system shall hold one compose fragment per service under `compose/`, each declaring its own volumes, the root file shall only include fragments, so that filling a fragment changes no other compose file, and every service of every fragment shall carry a `healthcheck` and a `health.probe` label in one of the three forms of Context; a fragment with volumes and no service shall pass, and a service without the label, with a value in no form, or marked `one-shot` without being a completed-successfully dependency of the API shall fail the check by name, in `check:product` on every commit. → command: `docker compose config --quiet` exits 0, and `node tools/submodules/compose-check.mjs` exits 0 on the tree and on a fixture fragment with volumes only, and exits non-zero on a fixture service with no label, on one with the value `tcp:5432`, and on a `one-shot` service the API does not wait for

A7. When `tools/footprint/measure.sh` is run with this compose project's own images, volumes and build cache removed by the project's label before the run and nothing global pruned, the system shall record the peak memory of the running stack, the disk taken by images and volumes and the time of the first build under `docs/evidence/footprint/`, and the README shall state those three numbers equal to the latest recorded run with the machine they were measured on. → command: `tools/footprint/measure.sh --check-readme` exits 0

A8. The system shall contain no reference to where the workspace came from (no dependency, remote, path or generator configuration, and no submodule other than the two of Context), no content carried over in `AGENTS.md` or `CLAUDE.md`, no file under `memory/` or `docs/` that came with the generated workspace, and no letter outside the Latin script outside the paths the fragments under `docs/sample-paths/` list; `AGENTS.md` shall hold the commands, the invariants, the name of the web application's test runner, the one way a module mock is written under ESM (`jest.unstable_mockModule` before a dynamic `import()`, `jest` from `@jest/globals`, no `jest.mock`) and the routing to the documents of this project that exist, with `CLAUDE.md` pointing to it. → command: `pnpm run check:product` exits 0 after finding no remote or dependency outside the declared ones, exactly the two submodules, no package scope in a manifest A4 reads other than this project's own and the public ones it installs, no generator configuration file, and no letter outside the Latin script outside the registered paths; `node tools/workspace/check.mjs --documents` exits 0 on the tree as it is, backlog included, after finding that every tracked path under `memory/` and `docs/` is `docs/Stark_Future_SE_Assessment.md`, lies under `docs/backlog/`, is the decision, prompt or sample-paths fragment of a ticket in `docs/backlog/`, or matches the `owns` list of one, and that no path under `memory/` exists while `docs/decisions/DT-094.md` does not; and the same command with `--history`, which refuses a shallow clone, is run once on a full clone when this ticket lands, finds the same for every path ever added under the two directories, and its output is committed in `docs/decisions/DT-001.md`; and before this ticket's first commit `grep -v -e '^#' -e '^$' "$ENTRY_DENY_LIST" | grep -rnIiF -f - --exclude-dir=.git .` prints nothing, with that count committed in the same fragment

## Test plan

A2 and A3 run in CI (DT-008) as a job that clones the pushed commit twice into empty directories, once with submodules and once without, with the copy of `.env.example` to `.env` and, for the first clone, once more with no `.env`. A5 runs against the same stack.

A4 is run first. It reads the resolved versions from the lock file, so a range in a manifest that resolves to an older major fails it.

`docs/evidence/footprint/` is a durable record with a reader: the `--check-readme` mode of A7 reads the latest run and compares it with the README; the measurement is repeated on the full stack before submission (DT-098).

Mutation for A3: make one compose fragment build from a path inside a submodule; the plain-clone run goes red.

Second mutation for A3: remove the preflight; the test goes red on the raw message.

Mutation for A4: add `ioredis` to one package manifest; the workspace check goes red and names the manifest.

`check:product` works from what this repository declares (its own package scope, its remotes, its two submodules, the sample-paths fragments) and fails on anything outside that, so no list of private names is kept in the tree. The same command is the place where later tickets add product-wide checks by convention: it runs every `tools/*/product-check.mjs` it discovers.

Mutation for A7: change one number in the README; the check goes red.

Mutation for A8: add a Ukrainian sentence to a comment in `apps/api`; `check:product` goes red and names the file and the line. Second mutation: add a package of a foreign scope to a manifest; it goes red and names the scope. Third mutation: commit a file `docs/guide.md` that no ticket owns; the documents check, green on the unmutated tree with its backlog, goes red and names the path. Fourth mutation: add a fixture file with a Ukrainian sentence and a sample-paths fragment that lists it; it passes with no edit to a file of this ticket, and with the fragment removed it goes red, whatever its directory is called.

Mutation for A1: write a password into one compose fragment; the compose check goes red and names the fragment.

Mutation for A2: mark `.env` as required in one fragment; the run with no `.env` goes red.

Mutation for A4, the runner and the queue: point the test target of one package at another runner, or add a second queue library to a manifest; the workspace check goes red and names the project or the library. For the canary: switch the coverage provider to v8; the canary's line is reported covered and the target goes red.

Mutation for A6: remove the `health.probe` label from one fragment; `check:product` goes red and names the service.

## Must not

Commit a secret or a real key, in the tree or in any commit of the branch. Put a password anywhere but `.env.example`, or give a credential variable a default in a compose file. Keep in `AGENTS.md` or `CLAUDE.md` any note or other product's name that came with the generated workspace. Commit the generated `memory/` folder or the generated documents under `docs/`, or create a file under `memory/` or a document under `docs/` other than this ticket's own fragments and evidence; the project documents there belong to DT-094. Upgrade a major version inside this ticket. Add product behaviour: the three applications answer health checks and nothing else. Read submodule content in a build or start step. Mount the Docker socket into any container.

## Out of scope

Generators, barrels and the generator of `.env.example` (DT-007). The gate for machine paths and private names (DT-002 A4, DT-099 A5); this ticket runs only the one search of A8 over what it brings in. CI (DT-008). The version freshness check (DT-006). The final README (DT-070): the README, `.gitignore` and `.env.example` exist already, and this ticket updates the README's clone command, the two start commands and the footprint line to what it built and removes the `TODO(placeholder)` markers on those parts, adds the database entries to `.env.example`, and extends `.gitignore`.

## Open questions

- Platforms for "works anywhere". Default: images are pinned by multi-platform index digests, CI proves linux/amd64, DT-006 checks that every image has an arm64 manifest, and the README states what was run on arm64.
- Host ports. Default: every published port is a variable with a default, so a reviewer with a busy port changes one line.
- The memory the README promises. Default: the measured peak plus a quarter; a measured peak above 8 GB would make a lighter compose profile necessary.
