# intake-request

- Provider: the intake package in `packages/intake`, called by the REST API and the MCP server
- Consumers: the REST upload route (DT-040), the MCP start tool (DT-042), the prepare handler that reads the job's document and queue item
- Guarantees: every call takes the authenticated account first; a blocked account, an unknown or unsupported file type, an empty file, a file over the server ceiling or over the plan's size limit, an unknown language or a pair with the same language on both sides, and an account at its limit of translations at once are each refused before any job exists; a refusal leaves no stored file, no upload row, no job, no document and no queue item; an accepted file becomes a stored upload, a job with the limits it was accepted under and its deadline, a document with its blocks and one `prepare` queue item in one READ COMMITTED transaction; the same idempotency key with the same request returns the same job, and with a different request is refused with `idempotency_conflict`
- Specification: [the intake function and its input](../../packages/intake/src/index.ts)
- Ticket: DT-045
- Last verified: 2026-12-12
- Conformance test: `packages/intake/src/intake.int.spec.ts::a README is stored, read, admitted and enqueued, and reads back from the database`
