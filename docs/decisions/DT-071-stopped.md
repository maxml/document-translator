section: Where the work stopped
replaces: Where the work stopped

The last piece finished is the two-phase intake of a file, the one function behind `POST /jobs`. What exists and is wired from end to end: accounts with sessions, `POST /jobs`, `GET /jobs/:id` and `GET /jobs/:id/output`, the intake, the queue and worker with the prepare, unit and finalize stages, the memo, the ledger, the acceptance check, the Markdown adapter, the local translation engine and its stand-in for tests, and the health routes.
- Not wired: the model gateway. The worker builds it at start-up and no code calls it, so no job spends model money, and no block is improved.
- Not built, with nothing in the repository but a placeholder or nothing at all: the web application is a scaffold whose home page shows the API health and an example user list, the administrator application is one placeholder page, and there is no MCP server, no PDF, subtitle or video adapter, no paid plan beyond the limits a plan row holds, and no load test.
- Not in the API: listing jobs, cancelling a job, a separate upload route, the improvements route the status points to, and a committed OpenAPI file with a drift check. The interactive API description is served at `/docs`, and it is generated from the running code.
- Not in the intake: source language detection (a request without a source language is refused with `source_language_required`), the upload history states `receiving` and `rejected` (they exist in the table and nothing writes them, and a refused file leaves no row), and steps after the engine (the memo key carries a fixed `no-hint` glossary).
- The status shows the source language and who named it, the unit counts and the low-confidence figures; it does not list the flagged blocks.
