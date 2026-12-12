section: Where the work stopped
replaces: Where the work stopped

The last piece finished is the two-phase intake of a file, the one function behind `POST /jobs`. What exists and is wired from end to end: accounts with sessions, `POST /jobs`, `GET /jobs/:id` and `GET /jobs/:id/output`, the intake, the queue and worker with the prepare, unit and finalize stages, the memo, the ledger, the acceptance check, the Markdown adapter, the local translation engine and its stand-in for tests, the health routes, and a measurement command with a golden set.
- Not built and staying cut: the upload quarantine, the parser sandbox and the malware scan, edge limits beyond the size check, the load test, continuous integration, Storybook as a service, YouTube links and subtitle files, glossaries beyond the fixed one, chat, the administrator application and paid plans. The reason for each is under "Scope of this delivery".
- Not in the API: listing jobs, cancelling a job, a separate upload route and a committed OpenAPI file with a drift check. The interactive API description is served at `/docs`, and it is generated from the running code.
- Not in the intake: source language detection (a request without a source language is refused with `source_language_required`), the upload history states `receiving` and `rejected` (they exist in the table and nothing writes them, and a refused file leaves no row), and steps after the engine (the memo key carries a fixed `no-hint` glossary).
- The status shows the source language and who named it, the unit counts and the low-confidence figures; it does not list the flagged blocks.
- Not measured: the cost per document and the latency through the stack. The measurement command exists and was run against the engine alone only.
