---
id: DT-045
title: Put one intake function under both doors
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-017, DT-021, DT-036, DT-043, DT-078, DT-094]
owns: [docs/contracts/intake-request.md, packages/intake/**, packages/shared-types/src/source.ts, packages/shared-types/src/request.ts, packages/shared-types/src/errors/intake.ts, packages/shared-types/src/errors/intake.messages.json, packages/shared-types/src/errors/index.spec.ts, packages/config/src/slices/intake.ts, packages/db/prisma/schema/uploads.prisma, packages/db/prisma/migrations/*_uploads/**, tools/gen/barrels.config.intake.json, docs/decisions/DT-045.md, docs/prompts/DT-045.md]
must_not_touch: [apps/web/**]
---
## Goal

The web interface and the MCP server create uploads and jobs through the same functions, so a rule added once holds on both doors and neither door contains logic of its own. Later tickets extend what the intake accepts by adding a directory, without editing this package's files.

## Context

The brief weighs this directly: "the web app and the MCP server are two front doors onto one core", and it rewards "a core that both front doors sit on without duplication".

The input is the same on both doors, a YouTube link or a file. DECISIONS.md, "The user names the source language, detection is the fallback": the source language is an optional field on both doors, and detection runs only when it is left empty.

The package `packages/intake` is that core boundary. It exports `receiveUpload(account, stream, declaredName, declaredType)`, `submitTranslation(account, request, idempotencyKey)`, `getStatus(account, jobId)`, `getOutput(account, jobId, as?)`, `listJobs(account)` and `cancelJob(account, jobId)`. Every function takes the authenticated account as its first argument, so a call without an identity cannot be written.

The request is `{ source, targetLanguage, sourceLanguage? }` plus the fields that extensions add. The source is a tagged value: `{ kind: 'upload', uploadId, contentSha256 }` or `{ kind: 'youtube', videoId, captionKind }`. The language of an upload may be unknown at this point, and it is then detected by the translation stage (DT-024).

Several later tickets need to change what the intake accepts or returns. To keep each of them inside its own files, this ticket creates four extension points, each discovered by a generated barrel:

- source kinds in `packages/intake/src/sources/<kind>/`: this ticket adds `upload`; DT-032 adds `youtube`. Until that directory exists, a request with the YouTube variant is refused with `unsupported_type`, because no handler claims the kind.
- request fields in `packages/intake/src/request-fields/<name>.ts`: each adds a field to the request schema with its validation; DT-096 adds the glossary field and is the only owner of that file; DT-026 adds the second value through the registry of values DT-096 provides, without editing it.
- output renditions in `packages/intake/src/renditions/<name>.ts`: `getOutput` resolves its `as` argument here; DT-031 adds `srt` and `vtt`.
- the release gate in `packages/intake/src/release/`: the only place that constructs a `ReleasedFile`. This ticket ships the default gate (size cap, empty-file check, type detection through the format registry). DT-050 depends on this ticket and takes over that directory with the quarantine state machine, and no caller changes.

Every upload is a row in the `uploads` table from the first version: id, account, state, size, sha-256, detected type, storage key and timestamps. This ticket creates the table with the states the default gate needs (`receiving`, `released`, `rejected`); DT-050 extends it through its own migration directory. The row is what lets a request for an upload be checked against its account.

`submitTranslation` writes the job row and enqueues one `prepare` item for it (the queue item kinds are defined by DT-021).

## Acceptance

A1. The system shall create uploads and jobs only through `receiveUpload` and `submitTranslation`, each taking the authenticated account, and a door module that imports the database, the queue or the file store directly shall fail an architecture test. → test: packages/intake/src/boundary.spec.ts::doors import the intake package and nothing beneath it

A2. The system shall represent the source as a tagged value with exactly one variant, and a request with two variants, with none, with a kind no source directory claims, or with an upload whose row belongs to another account shall be refused by the type and by the runtime schema. → test: packages/intake/src/request-schema.spec.ts::a request with both sources, neither, an unclaimed kind or another account's upload cannot be built or parsed

A3. When a request is submitted, the system shall require a target language on the engine's list, accept an absent source language and store it as unknown, validate a given source language against the same list, refuse a target equal to the given source, and when the pair is on the weak-pairs list of the configuration (written by the quality run of DT-060, empty until then) return the job with the warning `weak_language_pair`. → test: packages/intake/src/languages.int.spec.ts::an empty source language is accepted and stored as unknown

A4. When `submitTranslation` is called twice with the same key and the same request, the system shall return the same job; if the same key arrives with a different request, then the system shall refuse it with `idempotency_conflict`; and two concurrent calls with one key shall create one job. → test: packages/intake/src/idempotency.int.spec.ts::two concurrent submissions with one key create one job

A5. The system shall construct a `ReleasedFile` only inside the release gate, after the size limit of the uploading account's plan (read through `limitsFor`; the gate and `submitTranslation` each export the marker `planLimitEnforcer` and build a limit refusal through `limitRefusal`, DT-078 A2, A6), the empty-file check and type detection pass, with each failure carrying its own code (`file_too_large`, `empty_file`, `unsupported_type` with the accepted types named), and shall write the upload row in `receiving` before any byte is stored and move it to `released` or `rejected` after the gate decides. → test: packages/intake/src/release/released-file.int.spec.ts::a released file cannot be constructed outside the gate and every upload leaves a row in a final state

A6. When a job is submitted, the system shall, in one transaction, call `admitJob` of the plans package (DT-078 A7), which refuses the job with `translations_at_once_limit` when the account's jobs in flight are at its plan's limit, write the job row with the limits it was accepted under and with `deadline_at` set from the job deadline of the deadlines module (DT-095: for a PDF the deadline for the page limit the job was accepted under, which DT-054 A2 lowers once the page count is known; for a text or subtitle file the deadline for its size in bytes; for a link the deadline for the text file ceiling), and enqueue its `prepare` item, and `getStatus`, `getOutput`, `listJobs` and `cancelJob` shall return that job, and the upload reader shall return its upload row, to the owning account after a process restart and answer not found to any other account. → test: packages/intake/src/read-side.int.spec.ts::a submitted job and its upload are read back by their account after a restart and by nobody else, the job row carries its accepted limits and its deadline, a third submission of an account on the free plan with two jobs in flight is refused with translations_at_once_limit and leaves no row and no item, and five racing submissions with none in flight create two jobs

A7. The system shall keep every error code unique across the domain files of the catalogue, each with an HTTP status and a user message. → test: packages/shared-types/src/errors/index.spec.ts::every error code is unique and has a status and a message

A8. When a directory or file that follows the convention is added under `sources`, `request-fields` or `renditions` and the barrel generator is run, the system shall accept the new source kind, validate and store the new request field, and serve the new rendition through `getOutput`, with no edit to any other file of this package. → test: packages/intake/src/extensions.spec.ts::a fixture source, field and rendition added in a temporary copy work after the generator runs and no other file changed; and `node tools/docs/contracts.mjs --check` exits 0 with the boundary `intake-request` present, from this ticket's fragment `docs/contracts/intake-request.md` (the format of DT-094 A4), which links to the request schema

## Test plan

Integration tests run on Jest (ADR 0014) against a real PostgreSQL, with the file store on a temporary directory and the engine fake supplying the language list.

A1 is an import-graph test over `apps/api/src`. It is the choke point for the layering rule: DT-040 and DT-042 add their own tests that their modules import only this package and shared types.

A2 has a compile-time part (type tests that must fail to compile) and a runtime part (the schema used by both doors). The other-account case reads the `uploads` row.

A5 and A6 are the reader tests for the upload row, the job row and the queue entry this ticket writes. A6 also asserts that a rollback after the row insert leaves neither a row nor a queue entry. The limit on translations in flight is tested here at the function both doors call; each door repeats one case in the ticket where the door exists (DT-040 A1 for the REST route, DT-042 A1 for the MCP start tool, DT-032 A4 for a link).

A7 walks every file under `packages/shared-types/src/errors/` through the generated barrel, so a ticket that adds a domain file is covered without editing the test.

A8 copies the package to a temporary directory, adds one fixture of each kind, runs the generator and compares the file list before and after: only the fixture files and the generated barrels differ.

Mutation for A1: import the database client in a controller fixture; the boundary test goes red.

Mutation for A2: skip the account comparison on the upload row; the other-account case goes red.

Mutation for A4: drop the unique constraint on account and idempotency key; the concurrent submission test goes red with two jobs.

Mutation for A5: export the `ReleasedFile` constructor; the construction test goes red. Second mutation: write bytes before the row; the row-first assertion goes red.

Mutation for A6: enqueue outside the transaction; the rollback assertion goes red with an orphan queue entry. Second mutation: call `admitJob` before the transaction opens; the racing case of A6 goes red with a third job. Third mutation: write the job row without `deadline_at`; the insert is refused by the constraint of DT-020 A2 and the read-side test goes red.

Mutation for A8: register the fixture rendition by hand in a shared list; the file comparison goes red.

## Must not

Put a validation, a limit or an authorization rule in a door. Accept a file path, a URL to fetch or a storage name from a caller. Use the user's file name for anything except sanitized metadata. Export a second way to create a job. Return a job, upload or output without checking the account. Keep a hand-edited list of source kinds, request fields or renditions.

## Out of scope

HTTP routes and problem details (DT-040). MCP tools (DT-042). Quarantine, scanning and file checks (DT-050, DT-052, DT-054). Recovery of uploads left in `receiving` by a kill (DT-067; until it lands, the temporary-name write of DT-017 guarantees that no partial file sits at a final key). Fetching YouTube captions (DT-032). The glossary field (DT-096, with the value for the account's own glossary added by DT-026). Subtitle renditions (DT-031).

## Open questions

- Several target languages in one request. Default: one target per job, and a second language is a second job.
- The size limit applied by the gate in this ticket. Default: the two size limits of the account's plan (25 MiB for PDF and 170 kB for text formats on the one plan this version ships, DT-078 A1); this ticket's config slice `packages/config/src/slices/intake.ts` holds only the server ceiling no plan may pass, and DT-054 and DT-055 read the plan limits the same way and define no size limit of their own.
- Whether cancelling a running job stops the unit in flight. Default: the unit in flight finishes and is settled, and no further unit is sent.
