# Architecture

Document Translator turns a document in one language into the same document in another language through a queued pipeline: a local translation engine, code checks, and a language model that improves only the blocks that fail a check. Two front doors, a REST API and an MCP server, pass one intake and share one core.

## What this system is

Document Translator takes a document in one language and returns the same document in another: a PDF comes back as a PDF, a Markdown file as Markdown, a subtitle file as subtitles with its timings. It is meant for people who publish a YouTube channel in several languages and need transcripts back with timestamps kept. The reasons are in [the project brief](../projectBrief.md).

A document goes through six steps, in this order.

1. Intake: an upload is received with hard limits on size and time, stored in quarantine and inspected in a sandbox with no network before anything reads it; each failure has its own message and next step.
2. Reading: a Markdown or subtitle file is read into one internal structure of blocks; a PDF goes to a PDF engine that extracts text and does the layout, and sends each string to a translator endpoint of this service.
3. Machine translation: an engine running locally translates block by block, and requests to it are memoized.
4. Checks: code checks every answer (numbers, units, links, code spans, identifiers, placeholders, term consistency and the shape of the answer), and a block that fails is flagged.
5. Improvement: a language model improves only the flagged blocks; this stage is built on the OpenAI Agents SDK.
6. Write-back: the document is written back in the structure it came in, and the user sees what was improved, what was kept as source text and why.

The order is correction, improvement, correction: an edit of the improvement stage passes through the glossary again, so the agent cannot undo a correction. A translation always runs with a glossary.

There are two front doors onto one core. The web application talks to the REST API, and an editor or agent talks to the MCP server. Both pass the same intake package, so a document gets the same limits, checks, job and errors through either door. Neither door reaches the database or the queue on its own.

## Components and boundaries

Each bullet names what a component owns and what it must never do.

- API: NestJS on the Fastify adapter. It owns the REST surface and its sessions, and it hands every upload to the intake package. It never reaches the database or the queue on its own.
- MCP server: it owns the tools an editor or agent calls. It passes the same intake package as the API and never reaches the database or the queue on its own.
- Worker: NestJS. It owns the queue handlers and the fenced write. It never commits a result without holding its queue item, and never starts a child process that is not bound to its attempt.
- Improvement stage: it owns the language model calls, built on the OpenAI Agents SDK. It touches only flagged blocks, and its edits always pass through the glossary again.
- Web application: Next.js, with sessions of the audience `user`. It owns the pages a person uses and never defines an interface element of its own.
- Administrator application: Next.js, with separate sessions of the audience `admin`. It never accepts a `user` session.
- Interface package: `packages/ui` owns every interface element and runs Storybook as its own service. No interface element exists outside it.
- Translation engine: a machine translation engine that runs locally as a long-lived service on an internal network. It owns block translation and has no route out.
- PDF engine: a long-lived service on an internal network that extracts text and does the layout. It never translates by itself and has no route out.
- Parser sandbox: a long-lived service on an internal network that inspects uploads. It has no network and nothing reads an upload before it has run.
- PostgreSQL: it owns the application data, the pg-boss queue and the ledger. The application role can insert into and read the ledger and nothing else.

The components meet at these boundaries.

- The REST API, consumed by the web application and the administrator application.
- The MCP tools, consumed by an editor or agent.
- The intake request, which both doors pass and which carries the same limits and errors.
- The job event stream, which carries progress from the worker to the browser.
- The translation engine, which the worker reaches only behind its adapter.
- The translator bridge of the PDF engine, the endpoint of this service that receives each extracted string.
- The run protocol of child-process services, where a run row records the attempt and a token.
- The interface package, consumed by the web application and the administrator application.

[CONTRACTS.md](../../CONTRACTS.md) holds the meaning of each boundary: what crosses it, who may call it and which errors it returns.

## Seams and modules

A part of the system is added by putting a file or a directory at the path its kind names, and a generated barrel picks it up. A shared list is never edited by hand.

- A worker handler is a directory that exports its kind of queue item, and the worker barrel registers it. Start-up hooks and API start-up checks are found the same way.
- A format adapter, an upload inspector, an MCP tool, an intake extension point, a post-engine step and a glossary value are each a module at their conventional path, exposed by their own barrel.
- A screen is added to `packages/ui` with a story for every state. A web navigation entry and a job page panel are modules at their paths.
- An API module is found by path. Its error codes go in the file of its domain, with the user-facing messages in the sibling file.
- A schema change is a migration folder in the Prisma schema of its domain, named with a timestamp, what it does and the domain.

The barrels, the ADR index, the contracts file and the other shared files are generated from fragments and are regenerated, not edited. The patterns are listed in [the system patterns](../systemPatterns.md).

## Life of a job

1. An upload arrives through the REST API or the MCP server and passes the intake package. Its size and time are limited by the plan of the account, it is stored in quarantine and the parser sandbox inspects it with no network. A failure ends the job with its own message and next step.
2. When the upload is accepted, the job row and the pg-boss queue item commit in the same transaction, and the limits are stored with the accepted job.
3. The worker fetches the queue item and runs the handler registered for its kind. Every write of the handler's result goes through the fenced write, which commits only if the handler still holds the item at the attempt it fetched.
4. A Markdown or subtitle file is read into blocks by its format adapter. A PDF goes to the PDF engine, which sends each string to the translator endpoint of this service.
5. Each block goes to the translation engine behind its adapter. The call has one `reserved` event in the ledger before it and one `settled` event after it. A unit served from the memo or from another caller's in-flight call writes no ledger rows.
6. Code checks every answer, the glossary correction is applied, and a block that fails a check is flagged.
7. The improvement stage sends only the flagged blocks to the language model, with the same `reserved` and `settled` events. Each edit passes through the glossary again, so the order is correction, improvement, correction.
8. Progress goes out on the job event stream to the browser, so the page can be closed and opened again while the work continues on the server.
9. The document is written back in the structure it came in. The user sees what was improved, what was kept as source text and why.
10. When a container is killed in the middle of a job, the queue item is fetched again at a new attempt. The fenced write refuses a write from the old attempt, a child process of the old attempt is ended by its token, and a call that was reserved and never settled is decided by the stage that made it: engine stages resend and paid stages apply the outcome-unknown rule. Nothing is lost and nothing is corrupted.
11. A PDF is one unit of recovery: it starts again after a kill, and the memo makes the repeat cheap.

## Invariants

- No write of a handler's result commits unless the handler still holds its queue item at the attempt it fetched, and handler code gets a writing transaction only from the fenced write.
- A child process belongs to the attempt that requested it, its run row records that attempt and a token, and a run whose attempt is no longer active is ended by its token.
- The kinds of queue item are a registry: a handler directory exports its kind and the worker barrel registers it.
- The stage that makes a call decides, where the call is made, what happens to a call that was reserved and never settled.
- Every deadline and lease lives in one module, one start-up check validates every relation between them, and the timeout of a fenced transaction is derived from the work inside it.
- Every engine call and model call has exactly one `reserved` and one `settled` event in an append-only ledger, and the application role can insert into and read the ledger and nothing else.
- The queue is pg-boss on the application's own PostgreSQL, and no other queue library is allowed.
- Limits are values of the account's plan, enforced at intake only and stored with the accepted job.
- A session carries an audience, `user` or `admin`, and a route accepts only the audience it declares.
- No application container mounts the Docker socket.
- Text is English, and text in another language is allowed only as sample content under registered sample paths.

## Where to go for detail

- The code and its tests say what the system does, and they are the last word on behaviour.
- [CONTRACTS.md](../../CONTRACTS.md) holds the meaning of each boundary.
- The decision records are indexed in [the ADR index](../../docs/adr/README.md), and the log of decisions is [DECISIONS.md](../../DECISIONS.md).
- [The documentation index](../../docs/README.md) lists the documents that explain how to use and operate the system.
- [The backlog index](../../docs/backlog/INDEX.md) lists the changes that are written up but are not part of this design.
- [AGENTS.md](../../AGENTS.md) holds the rules for agents that work in the repository.
- The neighbouring memory files are [the project brief](../projectBrief.md), [the system patterns](../systemPatterns.md) and [the technology list](../techStack.md), and the repository entry point is [the README](../../README.md).
- The architecture diagrams are under docs/architecture/ and the runbook pages under docs/runbook/ once those exist.
