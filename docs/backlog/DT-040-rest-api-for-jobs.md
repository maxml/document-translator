---
id: DT-040
title: Expose the REST API for jobs with idempotency and problem details
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-045, DT-094]
owns: [docs/contracts/rest-api.md, apps/api/src/jobs/**, apps/api/src/uploads/**, apps/api/src/problem/**, apps/api/openapi.json, docs/decisions/DT-040.md, docs/prompts/DT-040.md]
must_not_touch: [packages/intake/**]
---
## Goal

A client can upload a file, start a translation, watch its state and download the result through a small REST API in which a retried request is safe and every error says what went wrong.

## Context

The brief reads the API as part of the data model: "what the core objects are, and what a client can do with them". A real document takes minutes, so creating a job answers at once with a status resource to follow. The brief also says that "Something went wrong" is not error handling.

This project requires the official NestJS idempotency package `@nestjs/idempotency` for the idempotency header. The requirement is tested, since a package named only in prose can be dropped without anyone noticing.

DECISIONS.md, "The user names the source language, detection is the fallback": the request has an optional source language field, and the status shows the language used and whether the user gave it or the service detected it.

The input is a file or a YouTube link, the same as on the MCP door, because both doors pass the same request to the intake package (DT-045).

Routes: `POST /uploads` (multipart, streamed into `receiveUpload`), `POST /jobs` (202 with a `Location` header), `GET /jobs/:id`, `GET /jobs` (paginated), `GET /jobs/:id/output`, `DELETE /jobs/:id` (cancel). The list of improved blocks, `GET /jobs/:id/improvements`, is added by DT-080 with the records it reads, and the status carries a link to it. The controllers translate HTTP to calls of the intake package and back, and hold no rule of their own.

There is one upload route in the product. It lives in `apps/api/src/uploads/` and is created here; DT-055 depends on this ticket and hardens the same module against oversized, endless and slow bodies. No second upload route is added anywhere.

`GET /jobs/:id/output` takes an optional `as` parameter and passes it to `getOutput` unchanged. The intake package resolves it through its renditions barrel, so a ticket that adds a rendition (DT-031 adds `srt` and `vtt`) edits no file of this ticket.

The status resource is the source of truth for progress. The event stream (DT-044) is a faster view of the same rows. The status also carries two counts that later stages fill: `improved_blocks` (blocks changed by the improvement stage, DT-080) and `low_confidence` (set by the translation stage, DT-024, when too many blocks of a job failed their check). Both are read through `getStatus` and are zero and false until those stages exist.

The modules are registered through the generated barrel as `apps/api/src/jobs/jobs.module.ts` and `apps/api/src/uploads/uploads.module.ts`. Errors are rendered by one filter in `apps/api/src/problem/`.

## Acceptance

A1. When a file is posted to `POST /uploads`, the system shall stream it into `receiveUpload` without buffering the whole body in memory, and when `POST /jobs` is called with a request for that upload it shall answer 202 with a `Location` header that points to the status resource; if the account already has as many jobs in flight as its plan allows (2 on the free plan), then `POST /jobs` shall answer with the problem `translations_at_once_limit`, which names the limit and its value, and create no job. → test: apps/api/src/jobs/create.int.spec.ts::a job is created with 202 and a status location, and a third job of an account on the free plan with two in flight is refused with translations_at_once_limit and the job list still holds two

A2. If `POST /jobs` arrives without an `Idempotency-Key` header, then the system shall refuse it with a problem that names the header; when the same key and body arrive again, the system shall return the first response from the `@nestjs/idempotency` interceptor, so that `submitTranslation` is called once for the two requests. → test: apps/api/src/jobs/idempotency.int.spec.ts::two identical creates call submitTranslation once and return the same response

A3. If any route fails, then the system shall answer `application/problem+json` with `type`, `title`, `status`, `code` from the catalogue and a `detail` specific to the cause, for every code in the catalogue and for unexpected exceptions, and no response body shall contain a stack trace or a generic message. → test: apps/api/src/problem/problem-filter.spec.ts::every catalogue code renders a specific problem and none is generic

A4. When `GET /jobs/:id` is called, the system shall return state, percent, units done and total (for a PDF job, whose total is not known while it runs, the count of strings answered with the total and the percent absent), flagged blocks (each with its flag, the reason when the flag is `not_improved`, and for a PDF job its occurrence count, since a repeated string is one block shown that many times in the output), `improved_blocks`, the improvement stage's own progress while it runs (blocks handled, counted from the stored improvement records, of blocks flagged, with the number flagged absent for a PDF job), `low_confidence` with its count, error code, source language and its origin (`user` or `detected`), read from the database rows through `getStatus`, together with a link to the list of improved blocks (`GET /jobs/:id/improvements`, the route and the records of DT-080 A6). → test: apps/api/src/jobs/status.int.spec.ts::the status shows progress, flags, improved blocks, improvement progress, the improvements link, low confidence and the origin of the source language after an API restart

A5. When `GET /jobs/:id/output` is called by the job's account, the system shall stream the output from the file store with a `Content-Disposition` built from sanitized metadata, pass the `as` parameter to `getOutput` and answer a value no rendition claims with `unsupported_rendition`; if the job belongs to another account, then every job route shall answer 404. → test: apps/api/src/jobs/output.int.spec.ts::the owner downloads the output, an unknown rendition is refused by code and another account gets 404 on every route

A6. The system shall keep the controllers free of business logic: modules under `apps/api/src/jobs` and `apps/api/src/uploads` shall import only the intake package, shared types, the framework and `@nestjs/idempotency`, and the create route shall carry the interceptor of that package. → test: apps/api/src/jobs/architecture.spec.ts::controllers import only intake and shared types and the create route uses the idempotency package

A7. The system shall generate `apps/api/openapi.json` from the routes, and a route or schema change without regenerating it shall fail the drift check; where the API serves a documentation route for that file, `@fastify/static` shall be a declared dependency of the API, since the interface package refuses to start on the Fastify adapter without it (ADR 0001), and the route shall answer 200 once the API is up. → command: `pnpm nx run api:openapi --check` exits 0 and, when a documentation route is registered, requests it on the started API and reads 200, and `node tools/docs/contracts.mjs --check` exits 0 with the boundary `rest-api` present, from this ticket's fragment `docs/contracts/rest-api.md` (the format of DT-094 A4), which links to `apps/api/openapi.json` and copies none of it

A8. When `DELETE /jobs/:id` is called and when `GET /jobs` is called, the system shall cancel through `cancelJob` and list through `listJobs` for the calling account only, with the optional `sourceLanguage` field accepted on create and passed through unchanged; the list shall be paginated, newest first, with a page size the caller may choose up to a stated maximum, the total count and a cursor to the next page, so that walking the pages returns every job of the account once and none twice while new jobs arrive. → test: apps/api/src/jobs/list-cancel.int.spec.ts::list and cancel act on the caller's jobs, an empty source language is passed as absent, and 137 seeded jobs are returned once each across the pages while a job is added between two page requests

## Test plan

Integration tests run on Jest (ADR 0014), start the API as it ships, on the Fastify adapter (ADR 0001), against a real PostgreSQL with the engine fake and call it over HTTP. The adapter run of ADR 0001 did not cover the idempotency package or the storage package on Fastify, so A1 (a real multipart upload streamed into the store) and A2 (the idempotency interceptor) are the first evidence for both on that adapter. The worker is not started except in A4, which seeds job events, unit rows and the two counts directly.

A2 wraps `submitTranslation` in a spy. The database also refuses a second job for one key (DT-045), so counting jobs cannot tell whether the interceptor is there; counting calls can.

A3 walks the generated catalogue barrel, so an error added by a later ticket is covered without editing the test. It also throws an unknown exception and asserts a problem with a correlation id and no internals.

A4 is the reader test for the job, unit and flagged-block rows as a client sees them. Its PDF case seeds a block flagged `kept_source` with an occurrence count of 7 and a block flagged `not_improved` with the reason `improvement_budget`, and asserts both come back with those values; the counts are counts of blocks, and the occurrence count says how many places in the output each one touches.

A5 runs a table of hostile stored names (traversal, quotes, CR LF, non-ASCII) through the header builder, and registers a test rendition through the barrel to show that `as` reaches it.

Mutation for A2: remove the idempotency interceptor from the create route; the spy counts two calls and the test goes red, while the job count stays at one.

Mutation for A3: return a fixed message for one code; the catalogue walk goes red.

Mutation for A5: drop the account argument in the output route; the other-account test goes red.

Mutation for A8: page by offset in place of the cursor; the paging test goes red with one job returned twice after the insert between two pages.

Mutation for A1: let the create controller catch the refusal of the limit and answer 202 with the newest job in flight; the third-job case goes red on the status and the code.

Mutation for A6: import the database client in a controller; the architecture test goes red. Second mutation: replace the package's interceptor with a hand-written one; the same test goes red.

## Must not

Validate, limit or authorize in a controller: those rules live in the intake package and the guard. Put the user's file name into a header or a path without sanitizing. Return a job id that reveals a sequence. Answer 200 with an error inside the body. Edit `apps/api/src/app.module.ts`. Add a second upload route. Interpret the `as` parameter in a controller.

## Out of scope

Limits at the HTTP edge for oversized, endless and slow bodies (DT-055). The event stream (DT-044). The subtitle renditions themselves (DT-031). Glossary routes (DT-096, DT-026). Administrator routes (DT-053). Computing `improved_blocks` and `low_confidence` (DT-080 and DT-024).

## Open questions

- Whether an idempotency key is also required on `POST /uploads`. Default: no, because an upload that is repeated creates a second upload row that is reaped when unused, and the job create is the step that must not double. A measured cost of repeated uploads on the volume would change it.
- How long a stored idempotent response is kept. Default: 24 hours, configuration.
- Page size of `GET /jobs`. Default: 20 per page, at most 100, cursor by creation time and id; the history screen (DT-048 A1) offers the sizes it shows from that range.
