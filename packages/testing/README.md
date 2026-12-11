# @document-translator/testing

Test-only infrastructure, in one package: real Postgres, Redis and RabbitMQ containers
(Testcontainers) and a fake JWKS issuer. It is **never** imported by anything that ships.

## What it gives a test

| Import                                  | Gives you                                                                                                            |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `@document-translator/testing/postgres` | `createIsolatedPostgres()` -> `{ database, connectionString, close() }`: a database created for this call only       |
| `@document-translator/testing/redis`    | `createIsolatedRedis()` -> `{ url, close() }`: a Redis container started for this call only                          |
| `@document-translator/testing/rabbit`   | `createIsolatedRabbit()` -> `{ url, vhost, close() }`: a vhost created for this call only (the URL already names it) |
| `@document-translator/testing/jwks`     | `createJwksIssuer()` -> `{ issuer, jwksUri, kid, jwks(), issueToken(claims, opts), close() }`: a fake token issuer   |

The factories take **no parameter**. Names come from one factory module (random suffix plus a
per-call counter), so a test cannot choose a name that collides with another file's.

## Isolation

- Postgres: one container per jest run (started in `globalSetup`), one `CREATE DATABASE` per call.
- RabbitMQ: one container per run, one vhost per call (created through the management API).
- The container endpoints travel from `globalSetup` to the workers in a state file: a fresh
  `mkdtemp` directory (0700, file 0600) whose path and run id are passed by environment
  variable (`TESTKIT_STATE_FILE`, `TESTKIT_RUN_ID`). A worker refuses a file of another run
  (a stale file left by a killed run). `globalTeardown` stops the containers and deletes it.
- Ryuk (the Testcontainers reaper) stays on; loading the package throws if
  `TESTCONTAINERS_RYUK_DISABLED` is set. No container is ever started with reuse.
- A jest worker kills itself within about a second if its parent process disappears, so a
  SIGKILLed run does not leave workers (and their Redis containers) behind.
- Container start is bounded by `STARTUP_TIMEOUT_MS` (120 s), strictly below the integration
  `testTimeout` (180 s).

## Why it cannot reach production (four independent layers)

1. **Lint** (`tools/eslint/test-kit-boundary.cjs`, used by the root `eslint.config.mjs` and by
   `apps/web/eslint.config.mjs`): outside test files, any string that names the package or its
   directory, and any import of a test file / `__tests__` / `test-support` module, is an error.
   Allowed: `*.test.*`, `*.spec.*` and `__tests__/**` under `apps/*/{src,app,lib}` and
   `packages/*/src`, this package, and `tools/**`. It uses `no-restricted-syntax`, not
   `no-restricted-imports`, because a per-directory override of the latter replaces its config.
2. **Manifest**: the package is `private`, and only `devDependencies` may list it (a test
   scans every workspace `package.json`, also under other keys and `link:` specs).
3. **Runtime**: every module of the package calls `assertTestRuntime()` at load, which throws
   unless `NODE_ENV` is exactly `test` (allow-list: unset, `production`, `staging`, `Test`,
   ` test` all throw).
4. **Build**: the build `tsconfig.json` of every app and package excludes `*.test.ts`,
   `*.spec.ts`, `__tests__/**` and `test-support/**`, so no file allowed to import the kit is
   compiled into `dist`.

A repo-wide text scan (`testing-repo-scan.spec.ts`) backs these up for what ESLint cannot stop
(an `eslint-disable` comment). The fake issuer holds its private key in memory only, binds
`127.0.0.1` on an ephemeral port, publishes only the public key, and writes no environment
variable or app config: nothing in this package can make a running service trust it.

## Running

- Unit tests (no Docker; part of `pnpm test`): `pnpm nx run testing:test`
- Integration tests (Docker; run by the CI `integration` job and the part gate, never by
  `pnpm test`): `pnpm nx run-many -t test:integration`, or one project:
  `pnpm nx run api:test:integration`, `pnpm nx run testing:test:integration`.
  This package's integration target runs with `--maxWorkers=2` to keep the load bounded. The
  isolation tests do not depend on it: both clients of each pair run concurrently inside one
  test file (`isolation.integration.test.ts`, in-process barrier), so the result is the same
  in band, with any worker count, and whatever else is in the run.

Container-backed files are named `*.integration.test.ts`; the unit configs never select them.

## Image tags

Every third-party image is listed once, in `src/images.json` (`src/image-refs.ts` exposes it to
the kit). The generator writes each compose `image:` from that file, and `src/images.test.ts`
reads the RAW YAML of every compose file (root files, `COMPOSE_FILE`, every `include:` and
`extends:` target, all services whatever their profiles; no `docker compose config`) and checks
every `image:` under any service key against it, that every `build:` has a local context inside
the project, and that every service the project enables has its image present. Every `FROM` line
of every Dockerfile (and of a `dockerfile_inline`) must match one closed grammar: `FROM
[--platform=<literal>|$BUILDPLATFORM|$TARGETPLATFORM] <listed image | scratch | earlier stage>
[AS <name>]`, on one line, with no variable, continuation or comment; anything else is refused.
The deploy-manifest image check, where a project has such a manifest, is a test file of its own
(`*-images.test.ts`) that the generator deletes whole when the manifest is not shipped. Add an image by adding a key to the JSON. The RabbitMQ tag is fixed (not `latest`). These live in JSON, so Dependabot's `docker`
ecosystem does not see them: bump them by hand. Images are pinned by tag, not by digest. Linux Docker only (no
`host.docker.internal` handling).

## Workspace guard

The GUARANTEE is "no write survives the kit run, from any process". The jest `globalSetup` and
`globalTeardown` (`workspace-guard/`) take a snapshot of the git workspace before and after the
run: `git status --porcelain` (untracked files included, ignored files excluded) plus a content
hash of every tracked and untracked non-ignored file. Any difference fails the run naming the
paths. Only the TMPDIR the run was given is excluded. Limit: a write that the writer itself
removes before the run ends leaves no difference, and from a child process it is not detected.
The patched `fs` in the test's own process (`setup-after-env.js`) is an early signal for
in-process writers only, not a guarantee.

## Recorded timing of the transferred api test

Command: `pnpm nx run api:test:integration` (the transferred api integration test, real Postgres
16).

| Machine          | Image cache | Wall time        |
| ---------------- | ----------- | ---------------- |
| not measured yet | cold        | not measured yet |
| not measured yet | warm        | not measured yet |

Integration tests are not run in the lane loop (heavy, Docker); the number is recorded from the
first real run in the part gate, with the machine and the cache state, and replaces this table.
