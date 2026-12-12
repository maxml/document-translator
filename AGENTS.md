# Working in this repository

Document Translator takes a document in one language and returns the same document in another. The README describes the product and how to start it. This file is for anyone who changes the code.

## Commands

Install once with `pnpm install --frozen-lockfile`. Start the whole stack with `docker compose up --build --wait`, with or without a `.env` file and with or without the submodules.

`pnpm run typecheck` checks types with `tsc --noEmit` in every project. `pnpm run lint` and `pnpm run format:check` check style. `pnpm test` runs the tests of every project, and `pnpm run test:tools` runs the specs of the scripts under `tools/`.

`pnpm run check:product` is the check that runs on every commit. It runs the product check (`tools/workspace/product.mjs`), the secret scan, the compose check (`tools/submodules/compose-check.mjs`), the document ownership check (`node tools/workspace/check.mjs --documents`) the workspace check (`node tools/workspace/check.mjs`) and the project graph check (`node tools/workspace/cycles.mjs`: the nx graph of our own projects has no cycle, which `nx run-many` needs for `pnpm build` and `pnpm test`). Later work adds a product wide check by putting a `product-check.mjs` under its own directory in `tools/`; the product check runs every such file it finds.

The secret scan command is `pnpm run scan:secrets`. It exits 0 when no key shaped string is tracked. The redaction tests of the logger and telemetry packages hold made up tokens on purpose and are left out of the scan by path.

## Invariants

The versions are Prisma 7, NestJS 12, Next.js 16 and TypeScript 6.0. The workspace check reads them from the lock file.

The API, the worker and every project under `packages/` run their tests on Jest with `@swc/jest`, which does no type check, and with `--experimental-vm-modules` in the test target. Types are checked by the `typecheck` target of each project. Coverage uses the istanbul provider. The coverage canary in `packages/testing` has one function no test calls, and the coverage report must show it as uncovered.

The web application and the administrator application run their tests on `vitest`.

No queue library other than `pg-boss` is allowed, and none at all until the work that adds the queue lands. The manifests and the lock file hold no `bullmq`, `redis` or `ioredis`, and no compose fragment declares a Redis service.

The only passwords in the tree are the local development values in `.env.example`, each marked as local only. A compose file holds no password and gives no credential variable a default. The provider key `OPENAI_API_KEY` stays empty in the tree, and tests never call a paid API.

Every service in a compose fragment under `compose/` has a `healthcheck` and a `health.probe` label. The root `docker-compose.yml` only includes the fragments. A build must not depend on the content of a submodule directory, because a clone without submodules has to start too.

Text is English. Text in another language is allowed only under the paths listed in a fragment under `docs/sample-paths/`.

A file under `docs/` or `memory/` belongs to a ticket in `docs/backlog/`. The document check fails on one that does not.

## Mocking a module under ESM

Write a module mock with `jest.unstable_mockModule` before a dynamic `import()` of the module under test, and take `jest` from `@jest/globals`. Do not call `jest.mock` in a new test.

## Where to look

`README.md` is the product description and the start commands. `DECISIONS.md` is the decision log. `docs/backlog/INDEX.md` lists the work and `docs/backlog/` holds one file per ticket with its acceptance criteria. `docs/Stark_Future_SE_Assessment.md` is the assessment brief. `compose/` holds one fragment per service.

[docs/README.md](docs/README.md) is the index of the project documents. It says which document answers which question, with the table of which source answers which question, and this file links to it instead of copying it.

The durable facts are in `memory/projectBrief.md`, `memory/systemPatterns.md`, `memory/techStack.md` and the architecture onboarding `memory/architecture/README.md`. `CONTRACTS.md` holds the meaning of each contract between components, and `docs/adr/README.md` lists the decision records. `OVERVIEW.md`, `CONTRACTS.md` and `memory/techStack.md` are generated: change their inputs and run `node tools/docs/overview.mjs`, `node tools/docs/contracts.mjs` or `node tools/docs/tech-stack.mjs`. The check of these roles is `node tools/docs/check.mjs`, and `pnpm run check:product` runs it.
