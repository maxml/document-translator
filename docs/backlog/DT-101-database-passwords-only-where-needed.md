---
id: DT-101
title: Give the API and worker containers only the application database credentials, and make the compose check see every place a password can hide
status: in_progress
priority: P0
size: M
risk: high
epic: EP-09
depends_on: [DT-001]
owns: [compose/api.yml, compose/worker.yml, tools/submodules/compose-check.mjs, tools/submodules/compose-check.spec.mjs, docs/decisions/DT-101.md, docs/prompts/DT-101.md]
must_not_touch: [compose/postgres.yml, .env.example]
---
## Goal

A process in the API or worker container cannot read the superuser or migrator password, and the compose check refuses a password literal wherever Compose would read one.

## Context

Found in the review of pull request #6 (DT-001).

`compose/api.yml` and `compose/worker.yml` load the whole `.env.example` and `.env` through `env_file`, so both containers receive `POSTGRES_PASSWORD` and `MIGRATOR_DB_PASSWORD`. The separate `app` role exists so that the running service cannot alter the schema or read what it should not; anything that can read the process environment (`/proc/self/environ`, a dumped config, a remote code execution) gets the superuser password and undoes that.

`tools/submodules/compose-check.mjs` enforces DT-001 A1 ("no compose file holds a password literal") by reading the direct keys of `environment:` only. A YAML merge key (`x-db: &db {POSTGRES_PASSWORD: hunter2}` then `environment: { <<: *db }`) and `build.args: { DB_PASSWORD: hunter2 }` both pass with no errors, although Compose resolves both.

## Acceptance

A1. In the running stack, the environment of the `api` and `worker` containers holds no value for `POSTGRES_PASSWORD` and none for `MIGRATOR_DB_PASSWORD`, and both still reach the database as the application role. → command: `docker compose exec api printenv POSTGRES_PASSWORD MIGRATOR_DB_PASSWORD` prints two empty lines, and `curl -fsS localhost:4000/health` exits 0
A2. The compose check fails on a credential name with a literal value reached through a merge key, under `build.args`, or in a top-level `x-*` block, and names the file and the key. → test: `tools/submodules/compose-check.spec.mjs::password literal behind a merge key or in build args`
A3. The compose check fails when the `api` or `worker` service would receive a non-empty `POSTGRES_PASSWORD` or `MIGRATOR_DB_PASSWORD`. → test: `tools/submodules/compose-check.spec.mjs::foreign database passwords stay blank`

## Test plan

A2 adds two fixtures, one per shape, and asserts a non-empty error list for each. Mutation: parse without `{ merge: true }` and the merge-key fixture passes, so A2 fails. A1 is run on the real stack after `docker compose up --build`.

## Must not

- Must not move a password into a compose file to make the check pass.
- Must not change the roles or their grants.
