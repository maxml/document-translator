# rest-api

- Provider: the API application in `apps/api`, routes under `/jobs`
- Consumers: the web application, and any client that creates a translation job and follows it
- Guarantees: every route needs a signed-in account and another account's job answers 404 on every route; `POST /jobs` takes the file as a multipart body and the languages as query parameters, requires an `Idempotency-Key` header, passes the key to the intake and answers 202 with a `Location` header that points to the status resource; the same key with the same request returns the same job and with a different file, even of the same length, is refused with `idempotency_conflict`; a file the server cut at its size cap is refused with `upload_too_large` and leaves no file, no job, no document and no queue item; every failure is `application/problem+json` with the code of the error catalogue, and an operational refusal of the storage or the engine keeps its own code and status; listing and cancelling jobs and a separate upload route are not part of this contract
- Specification: [the job routes](../../apps/api/src/jobs/jobs.controller.ts)
- Ticket: DT-040
- Last verified: 2026-12-12
- Conformance test: `apps/api/src/jobs/real-intake.int.spec.ts::the same key with another file of the same length is refused as idempotency_conflict and stores nothing`
