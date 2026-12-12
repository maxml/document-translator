# Decisions

What was chosen, what was cut, and what it costs. This file gives the short version and the numbers.

The decisions below were made for the full product. A record in the trade-offs section describes design, and its present-tense sentences state that design, not what the code does today. Where a part of the design is listed under "What was cut or left outside", it is not built. For what the code at this point does and does not do, the sections "What was cut or left outside", "Risks that remain", "Where the work stopped" and "With three more weeks" are the reference. The decision records under `docs/adr/` and the research under `docs/research/` are in the repository.

A number is written in the "Numbers" section only when a command that produced it and its raw output are in the repository. An entry that has no such run says "Not measured".

Sections marked "not measured yet" are filled from real runs before submission. A number that was not measured is never written here as if it were.

## Who this is for

People who publish the same YouTube channel in several languages: one video, one channel per language. Their document is the transcript. They upload a file (or paste a video link, if that part ships; see the order of work below), and get the same document back in the target language, with timestamps kept so the text can go back onto the video.

What a person gets from this delivery is narrower than that: they upload a transcript or script as a Markdown file, name its language, and get the file back in English, Ukrainian or German. Video links, subtitle files and timestamps kept for a video are not built. PDF is in the design because the brief requires it and because the same people translate scripts and briefs; the README says what is built.

## Trade-offs taken knowingly

### Machine translation does the translating, the LLM improves it

The brief says the content is translated "using an LLM". In this service a deterministic machine translation engine produces the draft, and an LLM stage built on the OpenAI Agents SDK improves it: terminology that must stay consistent across the document, words that depend on context, names that must not be translated.

Reasons: the engine returns the same output for the same input, and costs a fraction of a model call. Sending the whole document through a chat model would make the cost and the latency scale with length and would make a retry produce a different text. The LLM is spent where a deterministic tool fails.

What this costs: two moving parts in the pipeline, and a result whose base quality depends on the engine for the language pair.

### YouTube's auto-translated captions are not used

YouTube can serve captions already translated into another language, which looks like a free shortcut for this product. In our probe on 2026-12-10, from a residential address, one tool requested an auto-translated track of one video three times and got HTTP 429 each time; a second tool was refused with an IP block on its first attempt and got the track on an immediate retry. The original caption track of the same video downloaded in every run. No cause is claimed. The service fetches only the original track: a source that refuses intermittently cannot be a step of a job that must finish, and the engine the service runs itself was chosen for repeatability and cost in any case.

### A YouTube link may not work from a cloud machine

YouTube blocks most addresses that belong to cloud providers, and the maintainers of the transcript tools say there is no fix. Fetching by link was verified from a residential address only. On a cloud VM the link may fail with a "source blocked" error, and the file upload is the path that always works. Access to one's own videos through the official YouTube API with the owner's consent would remove this dependence; it is not built in this version.

### The user names the source language, detection is the fallback

The upload form and the MCP tool both take an optional source language. When it is given, it is used as is. When it is left empty, the service detects the language and shows what it chose. Detection on its own was the first proposal; it was reordered because a person who knows their document's language should not have to wait for a guess or correct one.

### Memoized requests, no translation memory

An accepted result is stored under a key built from the text hash, the language pair, the engine and its version, and the same request is not sent to the engine again while that result is in the memo. A retried job after a container kill finds its finished blocks there and pays nothing for them. Two cases do send the same text twice: an answer that failed the acceptance check is not stored, so the next job sends it again, and a call that was killed in flight is sent again when the item is delivered again, as often as the delivery cap allows.

A store of translated paragraphs that is searched for near matches was rejected. It needs matching rules, invalidation and maintenance that cost more than sending the text again.

### An existing project handles PDF, attached as a submodule

Writing a PDF layout engine is outside what this service is about. An open source project does extraction and writing back, and this repository adds an adapter around it. The cost is a dependency on that project's release rhythm and licence, both recorded in its ADR.

The PDF engine and the translation engine run from images pinned by digest, because building them from source took minutes and did not reproduce. The source of the PDF engine is attached as a submodule at the matching tag, so the code this repository adapts can be read and audited here. The stack does not read the submodules at build or at run time, so a plain clone starts the same way; the clone command with submodules is:

```
git clone --recurse-submodules <repository url>
```

The engine does the layout work itself: it extracts the text, sends each string to a translator endpoint that this service provides, and writes the translated strings back into the page. So for PDF the service's internal document structure is built from the strings that pass through that bridge, not from a parse of its own. That is a knowing deviation from "one internal structure for every format", taken because the alternative is the layout engine this project decided not to write.

### The Agents SDK in JavaScript

The brief names the Python package `openai-agents`. This service is written in TypeScript end to end, so a model stage would run inside the worker and share its transaction, ledger and budget code; a Python sidecar for one stage would add a second runtime, a second set of tests and a network hop inside the unit of recovery. In this delivery the model stage is not built, and the code does not use any agents SDK: the model gateway in `packages/llm` calls the Chat Completions endpoint through the `openai` package, pinned at 7.72.0, and nothing in the worker calls the gateway. Whether the JavaScript agents package would have lacked anything was not tried.

### Accounts in the first version

The brief does not ask for sign-in. It is here because an upload that is confirmed malicious ends with the file deleted and the sender blocked, and that needs an identity. The MCP server uses the same accounts.

### A personal access token for MCP clients, no OAuth

The MCP specification describes authorization through OAuth 2.1: the server answers 401 with a pointer to its metadata, the client discovers the authorization server, registers itself and runs an authorization code flow with PKCE. This service does not implement that. A user signs in to the web interface, creates a personal access token and puts it into the client's configuration as an `Authorization: Bearer` header on the MCP endpoint.

What the token gives. The server stores only the SHA-256 of the token and shows the plaintext once. Every MCP request passes one guard that looks the token up by hash, compares in constant time and resolves the account; the same guard function serves the web door, so a blocked account is refused on both. A missing, unknown, revoked or expired token and a token of a blocked account get 401 with a `WWW-Authenticate: Bearer` challenge. A request with a foreign `Origin` gets 403. Each tool acts as the token's account and sees only that account's jobs.

Why not OAuth. The service has one kind of client, a developer's own editor or agent acting for the developer's own account, and both clients the brief names accept a static header. OAuth would add an authorization server, client registration, consent and token refresh, and none of it changes what a reviewer can do with the service. The cost of the simpler choice is real: a token in a configuration file is a long-lived secret on the user's disk, it has no scopes narrower than the account, and a client that supports only the OAuth flow cannot connect. Expiry, revocation, a per-token rate limit and "last used" in the token list bound the first of these.

What a probe has shown: a guard of this kind was run on NestJS with each of the three HTTP adapters, with the official MCP client. A request with no token, with an unknown token and with a token of a blocked account got 401; a foreign `Origin` got 403; the tool list and a tool call carried the account's identity, and a second account's call carried its own. The client output is the same on all three adapters. Not shown: revoked and expired tokens, that one account cannot read another's jobs, and the challenge header (the probe's 401 carried none). The MCP server is not built in this delivery, so there was no live run from an editor.

With more time: the OAuth flow of the specification next to the token, so that a client can connect without the user handling a secret.

### The interface package, the administrator screen and account settings come before the YouTube link

Everything the brief requires is built first. After that there is not time for all of the rest, so the order of the second group was chosen on purpose. First: the interface package with Storybook running as its own service, the one screen of the administrator application with roles and service health, and the account settings with the plan and its limits. Second: translating from a YouTube link and choosing a glossary.

Why this order. The interface package is needed by the web screens anyway, so it is already on the path, and the administrator screen and the settings are small. The YouTube link is the riskier piece: it depends on an outside service that can refuse a request from a cloud address, and a reviewer would see that refusal as a failure of this service. A file as input always works.

What it costs. If no time is left for the second half, a product meant for people who run YouTube channels ships without the YouTube link and takes subtitle files only. If that happens, the README says so in its limitations and this section is updated with what was left out.

### Files on a Docker volume first

Uploaded and produced files live on a named volume behind a storage interface. Moving to S3-compatible object storage is a driver change. The trigger for moving is a second API instance or a deployment where the host disk is not durable.

### An uncalibrated judge

Translation quality is scored on a golden dataset by an LLM judge from a different model family than the model it scores. The judge is not calibrated against human labels, so its score is a diagnostic for comparing two versions of the pipeline on the same data. It is not an absolute quality grade.

### The job queue and the ledger

Record 0004 chooses pg-boss on the application's PostgreSQL as the job queue, and record 0011 chooses an append-only ledger and a memo table in the same database. Each record compares its choice with the alternatives named in its Context, says which of them were run and which were not, and lists the differences nobody measured with the ticket that would show a problem. Only the chosen queue and the chosen ledger, and for the ledger a JSON lines file, were run. The hand-written table, Graphile Worker, BullMQ on Redis, a message broker, a workflow engine and an event store were compared by reasoning only, and the records say so.

What the runs show, from the committed output of `tools/probes/queue-transaction`, `tools/probes/stale-worker`, `tools/probes/queue-heartbeat` and `tools/probes/ledger`:

- A job and its ledger row commit or roll back together through Prisma, and a duplicate ledger key rolls back the job sent in the same transaction.
- A worker that never completes an item loses it: the item was delivered a second time after 5.3 seconds with a 5 second expiry, and a killed worker's item came back after 9.5 seconds with the heartbeat on and 10.5 seconds with it off. The queue delivers at least once.
- A live handler that runs three times longer than the expiry window was delivered once with the heartbeat on and three times with it off.
- A worker paused past its expiry and resumed does not write or complete with the fence on (14 assertions passed, none red), and with the fence off 9 assertions were red. Removing the check and the affected-row count together, removing the lock and the count together, removing the check alone and removing the lock alone each went red; removing the count alone stayed green, because under the lock the check and the count test the same row version. The record states that and does not claim the count is pinned by one mutation.
- The application role refused UPDATE, DELETE and TRUNCATE on the ledger (three refusals) and the owner role was not refused.

What this costs: the library reports a stale attempt as zero affected rows and raises nothing, so the fence is code this project owns. The application role needs insert, update and delete on the queue's tables. The default Prisma transaction timeout of 5 seconds fails a 7 second transaction and has to be raised. A call that was reserved and never settled has an unknown outcome, and the ledger cannot tell whether the provider charged for it; which stages resend and which stop is a rule of the stage, not of the ledger. One limit of the runs: starting the library as the application role with its own migration switched on said ok only because the schema was already current, so migrations run under a separate role.

Entry gate, run with the deny list supplied on the records, the review rounds, the fragments and the four probe directories (`node tools/adr/entry-gate.mjs docs/adr docs/review docs/research docs/decisions docs/prompts tools/probes`), exit code 0:

```
entry gate: no findings
```

### PDF engine choice and the page-range decision

Record 0023 holds the choice of pdf2zh-next in its own container, driven through its command translator, the runs behind it and what was not measured. The engine is AGPL-3.0, accepted only for a component that runs unmodified in its own container. A PDF is one unit of recovery and page ranges are not used: in three repeats of the committed run the summed time of the three ranges was 1.24 to 1.34 times the whole-file time under a load average of 13.24 to 17.19, so that run showed no speed gain; the run is one fixture on one loaded machine, and the merged text matched the whole-file text on that fixture only. The other candidates were not run on the same files, so no candidate is ranked on measurements.

Entry gate, run with the deny list supplied, on the record, the research report, the probes and the fragments of this ticket (`node tools/adr/entry-gate.mjs docs/adr/0023-pdf-engine.md docs/decisions/DT-014.md docs/prompts/DT-014.md docs/sample-paths/DT-014.json docs/research/pdf tools/probes/pdf-engine`), exit code 0:

~~~
entry gate: no findings
~~~

### Translation engine and request memoization

Records 0016 (engine) and 0017 (memo) hold the decision, the runs behind it and what was not measured. The engine is LibreTranslate in a separate container; the memo is exact-match and the benefit is measured in the kill-and-restart run (DT-047).

Entry gate, run with the deny list supplied, on the two records, the research report, the probes and the fragments of this ticket (`node tools/adr/entry-gate.mjs docs/adr/0016-translation-engine.md docs/adr/0017-request-memoization.md docs/prompts/DT-015.md docs/sample-paths/DT-015.json docs/research/translation-engines tools/probes/translation-engines tools/probes/memo-duplicates`), exit code 0:

```
entry gate: no findings
```

### Files on a named volume

Record 0010 chooses a named Docker volume behind a storage interface for uploaded and produced files in the first version, against object storage from the first version and against file bytes in the database. Only the volume was run. The other two options were compared by reasoning, and the record lists them under Not tested.

What the run shows, from the committed output of `tools/probes/volume`:

- A 32 MiB file written by a non-root user was read back with the same sha-256 after the container was killed with SIGKILL and started again.
- A writer killed in the middle of a write made straight to the final name left a partial file at that name (138412032 bytes of 1073741824). A writer killed in the middle of a write made to a temporary name left nothing at the final name and a temporary file of 145752064 bytes. That is the evidence for the write rule of the storage package ticket: a temporary name, a sync and a rename.
- A fresh named volume refused a write by user 10001 until the mount directory was prepared.

What this costs: one host and no replication, so losing the host loses the files; the run kills the container and not the machine, so it does not show that the sync before the rename survives a power cut; the free-space check before an upload is accepted is the project's own code and was not run here.

Entry gate, run on the probe directory before it was committed (`node tools/adr/entry-gate.mjs tools/probes/volume`, with the deny list supplied), exit code 0:

```
entry gate: no findings
```

### Storage driver, free-space floor and write rule

The driver is `LocalDisk` of the official NestJS storage package, behind `FileStore`. This keeps the storage package choice in one implementation while callers use the same interface.

A put writes to a temporary name in a directory on the same volume, syncs the bytes, and then renames the temporary file to the key. It reports done only after the rename, so a completed key never names a partial file; startup removes temporary files left by a killed process.

The free-space floor defaults to 1 GiB or 10 percent of the volume, whichever is larger, and is set in the config slice. The check runs before the first byte of a put is read and also accounts for a declared size.

Keys are generated ids, never user-supplied file names. The driver is the single choke point that validates every key and performs every file system operation for stored files.

The two named volumes are created with the ownership prepared in the image, allowing the non-root user with uid 10001 to write on a fresh volume.

The accepted trade-offs are:
- Files stay on one host with no replication, so losing the host loses the files.
- No power-cut guarantee was measured.
- Backups are not part of the first version.

Moving to object storage is a driver change behind `FileStore`, triggered by a second API instance or a host whose disk is not durable.

### Ledger and budget cap

The ledger is the table `ledger_events` in `packages/db` (migration folder `20261211090200_ledger`, Prisma model `LedgerEvent`) and the package `packages/ledger`. A logical call is job, subject, turn index (0 when the stage has no turns) and stage. A call id adds the attempt number. Each attempt has one `reserved` row, written before the call, and at most one `settled` row, written after it. The unique key is the call id plus the event, so a second row of either kind is a unique violation, whether it arrives from a model call (`P2002`) or from a raw statement (`P2010`).

The application role holds INSERT and SELECT on the table and nothing else: no UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER, no column grants and nothing for PUBLIC. A correction is a new row. The migrator role and the table owner are not constrained by grants, as record 0011 states. The table has CHECK constraints for the event, the attempt, the amounts and the shape of each event (a reserved row has no status and no cost; a settled row has a status), each naming the NULL case.

`reserve` takes a lock on the job row (`FOR NO KEY UPDATE`) before it reads anything. Under that lock it sums the committed cost of the job, refuses with `budget_exceeded` when committed plus the estimate is above the cap (equal is allowed), allocates the attempt as the number of reserved rows of the logical call plus one, and writes the row. Nothing is written when the reservation is refused, so a refusal uses no attempt number. The committed cost of an attempt is its settled cost when that cost is known, otherwise its estimate: an abandoned attempt and an attempt settled with an unknown price keep holding their estimate. The cap is passed to every `reserve` call; where the cap of a job is stored is not decided here.

`settle` computes the cost from a price table passed by the caller, as the ceiling of tokens in times the input price plus tokens out times the output price, per million, in integer micro-dollars (the ceiling so that the cap is never undercounted). A model that is not in the table gives an unknown cost, stored as NULL and counted separately in every total; it is never stored as zero. An error settlement with no model and no tokens costs zero. Settling an attempt that has no reserved row is refused. The text of a call is accepted by both functions and neither stored nor used in any key.

`reserve` and `settle` accept only a `FencedTx`. The type carries a brand that a plain transaction and a copy of one lack, so passing either is a compile error (TS2345); at run time the function also checks that the object was registered by the fence and refuses it otherwise. The only constructor in this package is `makeFencedTx` in `src/testing.ts`, which `src/index.ts` does not export; the queue package takes its place when it exists. The index exports six functions: `defineStage`, `reserve`, `settle`, `findSettledSuccess`, `readJobLedger` and `listOutcomeUnknown`.

A stage must be declared with `defineStage` and a policy (`resend` or `outcome-unknown`); there is no default, and a reservation for an undeclared stage is refused with `unknown_stage` before any query. `findSettledSuccess` answers only from a settled row with the status success. `readJobLedger` returns per stage and in total the logical calls, attempts, tokens, known cost, attempts with an unknown cost and the attempts that are possibly paid (reserved, never settled) with their estimates. `listOutcomeUnknown` lists reserved attempts with no settled row that are older than the window.

The cap bounds estimates, not spend. A settlement above its estimate is stored in full and the job then stands past its cap; every later reservation is refused, including one with an estimate of zero. The gateway (DT-022) must therefore pass an upper-bound estimate for each call, the maximum tokens times the price. A success settled without usage, or with a model that has no price, keeps its estimate in the cap and is counted as unknown cost in every total, never as zero; only an error with no model and no usage costs zero.

A cost is known only when it can be computed from reported inputs. A token count that was not reported for a price component that is nonzero makes the cost unknown; a missing count for a component priced at zero counts as zero.

`reserve` refuses to run unless the transaction is READ COMMITTED (code `isolation_not_supported`). The cap is read after the job row lock is granted, and only that isolation level gives the read a fresh snapshot after the wait; under REPEATABLE READ or SERIALIZABLE the snapshot could predate a reservation committed by the lock's previous holder and let a second reservation pass the cap. The property is enforced in the function, not left to the caller.

Known gap: the type check of the sources passes with no errors, and a second configuration (`tsconfig.test.json`, script `typecheck:tests`) covers the specs and helpers. It reports eight errors, in two specs of this package, in its helper (the `pg` type declarations are not installed for it) and in the helpers of the database package. They are in test files written before this change and are left as they are; the sources are not affected.

Open: the length of the listing window and whether engine calls count against the cap (the ticket's defaults stand; neither is pinned by a test).

### Core data model

The core tables are `jobs`, `documents`, `blocks`, `units` and `job_events`, in the package `packages/db`. The schema is one file per domain under `packages/db/prisma/schema/` (`base.prisma` holds the generator and the connection, `core.prisma` the core models) and the migrations are folders under `packages/db/prisma/migrations/` whose names end with the domain. The generated client is written to `packages/db/generated/prisma`, which is not committed; `postinstall` and the test global setup generate it, and the image build runs the generation step.

Rules live in the database. A job state outside the seven states, both source kinds or neither, a failed job without an error code, a source language without its origin and a missing deadline are refused by CHECK constraints. A CHECK passes on NULL, so the two constraints that tie a value to a list (`youtube_caption_kind`, `source_language_origin`) name the NOT NULL case explicitly; the first version let a NULL origin through and the impossible-row test caught it.

State changes go through one function, `transition_job(job, to, error_code)`, `SECURITY DEFINER` with `search_path = pg_catalog, public, pg_temp` and every reference schema-qualified, so a temporary table of the caller named `jobs` cannot take the place of the real one. It locks the job row, checks the pair against a table written once inside the function, refuses everything else (terminal states have no way out), changes the state and appends the event in the caller's transaction. `app` holds no UPDATE on `jobs.state` and none on `jobs.event_seq`, no INSERT on `event_seq` and no INSERT on `job_events`. `append_job_event(job, kind, payload)` increments `event_seq` in one UPDATE, whose row lock makes concurrent appenders take turns and a rolled-back transaction give its number back, so numbers are gapless. The package holds the same table as `JOB_TRANSITIONS`; a test compares it with the database for all 49 pairs.

The Prisma client inserts static defaults itself, which needs the INSERT privilege on that column, so `event_seq` has a database-side default (`dbgenerated`). Prisma Migrate cannot express any of the SQL above, so it is written by hand in the migration folders.

The client facts measured on 7.10.1 with the PostgreSQL adapter:

- A `SELECT pg_sleep(...)` through `$queryRaw` fails with an unsupported-data-type error, because the adapter cannot read the type `void`. The pool of this package relabels a `void` column as `text`, so the call returns an empty string.
- A serialization conflict lost at commit arrives as a bare driver error with the code 40001 in its cause, not as `P2034`. The client maps it to `P2034`; `writeConflict` recognises both forms.
- A unique violation is `P2002` from a model call and `P2010` from a raw statement, with the index name at `meta.driverAdapterError.cause.constraint.index`. A check violation is `P2039` from a model call and `P2010` from a raw statement, with the name in the message text. A transaction past its timeout and a wait for a connection past its limit are both `P2028`; the message tells them apart (`expired transaction` against `Unable to start a transaction in the given time`).
- The adapter does not close a pool it is handed, so `$disconnect` of this client ends it; without that the connections of a finished client stayed open for the idle time and the pool-size test counted 13 connections against a size of 10.
- Every connection is opened with the startup option `-c TimeZone=UTC`.

Two workarounds in `packages/db/src/client.ts` stand in for behaviour of the library that the tests assume and the pinned version does not have: the pool relabels `void` columns as `text` (the first bullet), and `$transaction` of the returned client rethrows the commit-time conflict as `P2034` (the second). Both are small, isolated in that file, and can be dropped when the library does it itself.

The Jest configuration `packages/db/jest.config.js` has one changed line: its global setup is `bin/jest-global-setup.js`, which generates the client and then runs the setup that starts the throwaway database. A test run starts from a copy of the repository that does not hold the generated client.

The package builds to `dist` like the other packages and exposes `@document-translator/db/errors` (the error functions with no import of the generated client) next to the main entry, so the API reads error codes only through this package; the product check refuses a library error code written as a literal anywhere else. The package exports the library code and the database code of a unique violation as constants for tests that build the error a model call raises.

The pool is 10 connections per process. Fifty concurrent transactions that each hold 300 ms commit with a transaction timeout of 10 seconds and a connection wait of 4 seconds.

The migration step is `packages/db/bin/migrate.mjs`. It refuses to start unless it runs as `migrator`, refuses a folder whose domain has no schema file, an unapplied folder that sorts before an applied one, and a `DROP COLUMN` that no earlier statement of the file copies into another column or table; then it runs `prisma migrate deploy` and the seed loaders, each in its own transaction, naming the loader that failed.

The compose database and its `public` schema are owned by `migrator` and the membership that lets `migrator` end sessions of the application role is granted at role creation, both by `compose/postgres/init-roles.sh`.

Round 1 of the review changed how the job rules are enforced. The rule is one property: the application role changes a job's state, deadline and error code only through database functions that write the event in the same transaction, and the functions refuse any transition the state machine does not allow (no event after a terminal state, no forged `state_changed` event, an error code set exactly when the state is `failed` and never empty). Three things hold it. The functions `transition_job`, `append_job_event` and `narrow_job_deadline` are owned by the migrator, `SECURITY DEFINER` with a fixed search path. The application role has no UPDATE on `jobs.state` and `jobs.event_seq`, no INSERT on `event_seq` and no write on `job_events`. A trigger on `jobs` refuses, for any role other than the table owner, a change of `state`, `event_seq` or `error_code` and keeps the stored `deadline_at`, so the rule also holds where a column grant cannot express it.

The application role keeps INSERT on `state` and `error_code` and UPDATE on `error_code` and `deadline_at`, although the first version of the rule asked for none. The tests written before the review insert jobs with an explicit `state` and `error_code` as the application role, expect a check violation (not a privilege error) for an update that blanks `error_code`, and expect a plain update of `deadline_at` to succeed. A column grant cannot give those answers, so the trigger and the table checks do the refusing. The mechanism, a trigger plus CHECK constraints in place of column grants, was accepted because those tests write the columns as the application role; the property it must keep is unchanged: every change of a job's state, deadline or error writes its event in the same transaction or is refused, illegal transitions are refused, the deadline only moves earlier, the error code is set exactly when the state is `failed` and is never empty, and state, `event_seq` and `job_events` are not granted. One part of the property is not met: an insert by the application role should start only in the initial state, but two of those tests insert a job already `failed` with an error code as the application role (the baseline row of the impossible-job cases and of the update case), so such an insert is stored and gets its `state_changed` event from an insert trigger instead of being refused. Refusing it needs those two tests to insert their baseline as the migrator. A plain update of `deadline_at` succeeds and leaves the stored moment; the deadline moves only through `narrow_job_deadline`, which stores the earlier moment of the two. The checks `jobs_error_code_state_check` (error code set exactly when failed, never empty) and `job_events_state_kind_check` (a `state_changed` event carries a state and no other kind does) hold the same rules for any writer.

`getJobStatus` returns the stored `state` and `errorCode` of the job next to the counts, so a client that asks after any restart gets the state without reading the last event.

The grants go to the role named by `APP_DB_USER` (`app` when it is not set), never to a literal. The step stores the name in the function `public.dt_app_role()` before it applies the folders, and a migration reads it by calling that function (a role-level custom setting would be the natural place, but PostgreSQL 16 lets only a superuser set one and the migrator is not a superuser). After the folders are applied the step checks that this role holds no CREATE on the schema or the database, no UPDATE on `jobs.state` or `jobs.event_seq`, no INSERT on `jobs.event_seq`, no DELETE on `jobs`, no write on `job_events` and no superuser, role-creating or database-creating attribute; a held privilege fails the step before the seed loaders run. The step also refuses to start as the role named by `APP_DB_USER`, whatever `MIGRATOR_DB_USER` says, because compose builds the connection from the migrator variable alone.

The dropped-data check of the step reads every statement of an unapplied folder (comments, quoted text and dollar-quoted bodies handled) and refuses a column drop with or without the word `COLUMN`, several drops in one `ALTER TABLE`, and a drop that no earlier statement copies into another column or table; `UPDATE ... SET column = NULL` is not a copy. It also refuses `DROP TABLE`, `DROP SCHEMA`, `TRUNCATE` and `DELETE FROM`, and a statement it cannot classify (a `DO` block or an `EXECUTE` that mentions a drop, an unknown `DROP` form). Function and trigger bodies are not read, because they do not run at migration time.

Two decisions about the spec text. A6 says the application role is refused every DDL statement, and that means every change of shared schema: the role keeps the TEMP privilege, because a temporary table is private to its session and changes nothing shared, and the tests of the transition function create one on purpose. The application role can also set its own session defaults with `ALTER ROLE ... SET`; the application's connection therefore sets every setting it relies on (`TimeZone` and `search_path`) as a startup parameter, which wins over a role-level or database-level setting, and the database functions carry a fixed search path. A test sets a hostile search path and time zone on the role and checks both the client and the functions.

Open: none for the database layer.

### Model gateway and its price table

Every call to the language model goes through one gateway in `packages/llm`. It serves the stages `improve` and `chat` only, and refuses a stage that the ledger registry declares with the policy `resend`. One attempt is two fenced writes under the attempt the caller holds: `reserve` before the request and `settle` after it. The request itself leaves outside any transaction, so no connection is held while the provider is slow. A retry is a new attempt with a new reservation; the gateway is the only retry layer, and the SDK client is built with its own retries set to zero. Only an unavailable provider and a timeout are retried, and the cap is checked again by each new reservation.

Failures are values, not exceptions: `provider_unavailable`, `provider_timeout`, `provider_quota`, `provider_invalid_request`, `provider_refused`, `provider_not_configured`, `budget_exceeded` and `provider_aborted`. A caller abort cancels the request, makes no retry and settles the attempt as an error with the code `provider_aborted` and an unknown cost, because the ledger stores only `success` or `error`. A dropped connection, a timeout and an abort settle with an unknown cost; an HTTP error answer settles at zero. Without a provider key the stack starts, readiness shows a degraded `model_provider` check, and every call returns `provider_not_configured`.

The provider timeout, the retry count and the backoff are arguments with no default; the worker start-up hook reads them from the deadlines module. The tests run on a fake provider, and the shared test setup fails any test that opens a connection to a non-local host, even when the test swallows the error. The same guard is preloaded into the child processes and worker threads that a test starts (through NODE_OPTIONS for children that inherit it and through the worker options), so a connection from there fails inside that process with the guard's error; the setup's check after each test covers the test's own process only.

The cap is checked against an upper bound of the call that the caller cannot lower: the input side is the larger of the caller's estimate and the UTF-8 byte length of the full prompt plus a fixed 64 for the request framing, because a token of the provider's byte-pair tokenizer is at least one byte, so bytes bound tokens from above. The output side is the output limit sent with the request. A completed answer whose token counts are missing is returned with its text and an unknown cost (null, the ledger's rule for a missing count) and is never retried, because the provider has answered and charged; only an unavailable provider and a timeout are retried.

The price table in `packages/llm/src/prices.ts` holds the provider's published standard prices in integer micro-dollars per million tokens. The default model is `gpt-6-luna`, at $0.10 per million input tokens and $0.50 per million output tokens. This is a local choice for the default, not a measured one: on 2026-12-12 the pricing page https://developers.openai.com/api/docs/pricing listed it as the lowest priced general text model of the current line (gpt-4.1-mini is $0.40 and $1.60, gpt-4o-mini $0.15 and $0.60), and its model page https://developers.openai.com/api/docs/models/gpt-6-luna describes it as the most efficient model for focused, high-volume tasks, labels it the latest, supports the Chat Completions endpoint that the adapter uses, and gives a context window of 1,050,000 tokens and 128,000 output tokens. Refining a translation is a focused, high-volume task, which is why a cost-efficient model is the default. The pages state no publication date. The model is configuration (`LLM_MODEL`); the default can change when the quality measurements choose another model, and a model enters the table only with its published price. Cached input is not modelled, which only overestimates the cost.

The default cap per document, `LLM_JOB_CAP_MICROS`, is 263375 micro-dollars. The number is a project choice, not a sourced figure: 125 calls per document, each at the worst case that the bound above gives for a prompt of about 4000 tokens (16000 bytes of prompt text) with 1000 output tokens, which is 16064 x 0.10 + 1000 x 0.50 = 2106.4, rounded up to 2107 micro-dollars per call, and 125 x 2107 = 263375. The cost report can set another value through the environment.

### Translation units

The package `packages/units` turns a document into an ordered list of units, one engine request each. `splitDocument(document, { maxChars? })` reads text only through `translatableBlocks`, so code blocks never reach a unit. A block whose engine text fits is one unit and is never cut. A longer block is cut after a sentence end (a terminator, optional closing quotes or brackets, then whitespace), a sentence longer than the limit at a word boundary, and text with no space at a grapheme boundary that never falls inside a run of digits. A protected span is never cut. Units do not overlap: the texts of a block's units concatenate to the block text, and a spec checks this on generated documents with every block kind, blocks far over the limit, text without punctuation, scripts without spaces and timed captions.

The hard maximum is the setting `UNIT_MAX_CHARS` in `packages/config/src/slices/units.ts`, default 150 as recorded in ADR 0019 (the brief's figure of about 300 is not the recorded value). It is measured on the text sent to the engine, in UTF-16 units, so a long URL kept out of the engine text does not count against it. `createUnit` is the only way to get a `Unit` and refuses an engine text over the configured maximum, whatever size the caller asked for; `splitDocument` refuses a size above it.

Protected spans are replaced in the engine text by a placeholder (`U+27E6`, a number, `U+27E7`), with the marks repeated when the plain text already contains the mark. `unit.assemble(answer)` puts the spans back exactly and the source whitespace around the answer, and refuses an answer that lost, repeated or invented a placeholder, so the caller can retry or keep the source. A unit with nothing but placeholders reports `needsEngine: false`. A timed block cut into parts divides its interval across the parts in proportion to their source length, in order, adding up to the original.

Not done, on purpose: grouping small adjacent blocks into one unit (the ticket's default). One engine answer would have to be split back into blocks, which the engine does not support reliably, so each unit belongs to exactly one block and the output is placed without searching for seams. Unit ids are the content hash of block id, offsets, size setting and text, so the same document and settings give the same ids.

### Translation stage

The package `packages/translate` has three handlers: prepare (parse, split, store the document, blocks and units, enqueue one unit item per unit, in fenced batches of at most `FENCED_TX_ROWS` rows, the last batch marking the document complete and finishing the item), unit (memo lookup, one engine call under a ledger reservation, unit check, then result, settlement, memo entry and event in one fenced write that first locks the job row so the final `unit_done` event reports every unit done) and finalize (join units, check each block through `AcceptedTranslation`, write the output under a key of this attempt, and in one fenced write name the key, set the quality figures and move the job to `succeeded`). The worker makes one call, `registerTranslateStages(deps)`, before it exposes the handlers.

Output cleanup never deletes an object that committed state may name: the stored object is removed only when the transaction certainly rolled back (the write threw inside it, or the fence refused the attempt). After a rejection of unknown outcome, such as a dropped connection during COMMIT, the object stays; at worst an unreferenced object is left behind.

A block whose joined units fail the block check keeps its source text, is listed with its reason and unit positions in the `output_stored` event (`flagged`), and its unit answers are removed from the memo so the rejected candidate is not served again. The low confidence share is flagged blocks over translatable blocks, never over units. A unit that waited for another caller's engine call records `shared_call`.

Memo invalidation is a compare-and-delete (`memo.evict(tx, key, expectedText)`): finalize drops the memo entries of every unit of a kept-source or flagged block, and only while an entry still holds the candidate that job rejected, so a newer accepted answer under the same key survives a redelivered finalize. Known limit: a second identical job can reuse the rejected answers before the first job's eviction runs; its own finalize rejects the same block the same way. A job evicts only the entries it produced from the engine itself (unit `textSource` is `engine`); an entry it consumed as `memo` or `shared_call` was accepted elsewhere and is never evicted by this job.

Known limit: a unit answer is written to the memo when the unit passes, before its block is accepted; until that job's finalize evicts it, an identical job can reuse it, and that job's own finalize rejects the same block the same way (no wrong output, possibly one more engine call later).

Not in this delivery: source language detection. A job without a source language is refused at intake with the existing typed refusal (`source_language_required`); the translation stage does not detect. Reason: the deadline and the minimal end-to-end scope.

Not in this delivery: post-engine steps and request contributions from other packages (repair steps, terminology). The unit stage sends the engine answer straight to the unit check, and the memo key carries a fixed `no-hint` glossary. Reason: the deadline and the minimal end-to-end scope.

### Internal document structure

The package `packages/document-model` holds the one shape every format converts into: `Document { meta, blocks }` and `Block { id, kind, text, timing?, locator, protectedSpans, translatable, translations }`. It has no dependency on a format library, the database client or NestJS (a spec reads its imports and manifest to prove it). The block kinds are `heading`, `paragraph`, `list_item`, `table_cell`, `code`, `caption_segment` and `other`.

`createDocument` is the only way to get a `Document`: the class constructor needs a module-private token, and `fromJSON` and `fromRows` both end in `createDocument`. It refuses duplicate block ids, an unknown kind, a missing or null locator, timing that ends before it starts or a timed block that starts before the preceding timed block, a protected span outside the text, and a locator that is not plain JSON. Everything it returns is deep frozen and does not alias the caller's objects.

The source text of a block never changes. `attachTranslation(document, blockId, language, text)` returns a new document with the translation set for that language, keeps the other languages, and is refused for a block that is not translatable. `translatableBlocks` is the only source of text for translation and leaves out `code` blocks; the constructor sets `translatable` from the kind, so a translation cannot be built onto a code block either.

Block ids are the first 32 hex characters of SHA-256 over the length-prefixed position path and source text (`deriveBlockId`), the default the ticket named: the same bytes give the same ids and an edited block gets a new id. The adapter chooses the position path; it must be unique per block.

Inline code and link targets stay inside the paragraph's text. The adapter marks them as `protectedSpans` (UTF-16 offsets, sorted, not overlapping) and the invariant check of DT-058 verifies they survived; they are not blocks of their own. `meta.adapter` and every `locator` are opaque JSON that only the producing adapter reads, which is how the output keeps the user's structure.

Storage: the migration `20261211140000_document_core` adds `documents.meta` and, on `blocks`, `block_key` (the block id; `blocks.id` stays a database uuid), `locator`, `timing`, `protected_spans` and `translations`, with a unique `(document_id, block_key)`, a kind check and a check that a code block holds no translation. The package maps to and from rows in `toRows` and `fromRows` and runs no SQL itself. The reader test stores documents through the application role and loads them in a separate process.

### The translation engine runs unmodified, baked with its models, behind one adapter

The engine image is pinned by digest in the compose file and in the Dockerfile, and `services/translate-engine/verify.sh` fails when either file uses a tag, when the two digests differ, or when `models.lock` no longer matches the seal recorded in the Dockerfile. The language models (English, Ukrainian, German, both directions between English and each) are downloaded at build time and each file is compared with the checksum in `models.lock`; a mismatch fails the build. The container then starts with no route out: `services/translate-engine/offline-start.sh` starts it on an internal network, waits for health and translates a sentence.

The checksums were recorded from the first download, so they prove that the files did not change since, not that the files are the ones the model authors published.

The adapter has no sidecar, because the engine stays unmodified. `engineVersion` is the image digest, the software version read from `GET /spec` and a fingerprint of the language list read from `GET /languages`. The engine serves no model version, so a changed model file under the same digest and the same language list would not change `engineVersion`; the digest check in `verify.sh` and the sealed `models.lock` are what keep the model files fixed.

The response check has two rules. The recorded garbage answers of the engine are lists of language names written in the target language, which are not the English names the engine serves, so the rule that compares an answer with the served names does not catch them; the rule on shared numbers, addresses and placeholders does. A source without such tokens is never refused by the second rule, so a garbage answer to a plain sentence passes.

### Memoized engine requests

The memo is two tables (migration folder `20261211130000_memo`) and the package `packages/memo` with three functions: `lookupOrClaim`, `store` and `release`. The package never calls the engine. The application role may select, insert, update and delete both tables and may not alter them. Neither table holds an account or a job id.

The key is the SHA-256 of nine length-prefixed records in this order: key schema version, engine id, image digest, model version (the whole `engineVersion` string of the adapter, which includes the digest, the software version, the language fingerprint and the models checksum), source, target, format, glossary field and the SHA-256 of the core text. A record is the decimal UTF-8 byte length, a colon and the bytes, so two requests that differ in any field never share a key. The core text is the text without its leading and trailing space, tab, carriage return and line feed, in Unicode NFC with every line ending turned into a line feed. The text the engine receives is the core text exactly as given. The boundary whitespace of the request is kept in the claim row, so that `store` returns the engine text with the whitespace of the caller that holds the claim, and a hit returns it with the whitespace of the caller that asks.

A request whose text is empty or only whitespace has nothing to translate. `lookupOrClaim` answers it with a hit that carries the text unchanged, without a database access, without a claim and without a ledger row.

A claim is one row with a lease counted by the database clock from the moment it is taken. It is taken in one statement that succeeds when there is no claim, when the lease has run out, or when the claim belongs to the same queue item at a smaller retry count. After winning a claim the caller reads the entry once more, because the previous holder may have stored it between the first read and the claim; when the entry exists the claim is given up and the answer is a hit. A waiting request polls at the interval it was created with, holds no connection and no transaction between polls, and ends when the entry appears or when it wins the claim. Inside one process the waiters of one key share one timer. `release` and `store` act only on the row that still carries the claim id.

`store` runs in the fenced transaction of the queue. The ledger does not export its fence check, so `store` asks the ledger's public `reserve` with an input that is rejected before any query: a transaction that is not fenced is refused with `not_fenced`, any other answer means it is fenced. The same function refuses a transaction that is not READ COMMITTED with `isolation_not_supported`.

The error catalogue of the package (`memoMessages`, each code with a message and a next step) lives in the package and is not exported from its index; the shared catalogue of the shared-types package does not list these codes yet.

### PDF: one service, one supervisor, one bridge, and what the first version leaves out

A PDF goes through the engine of ADR 0023 once, in one `pdf-run` item that the intake enqueues in place of `prepare`. The engine runs as one long-lived compose service from the pinned image, on an internal network whose only other member is the worker; the Docker socket is mounted nowhere and nothing is built or read from `vendor/pdf-engine`. A small supervisor (standard-library Python, mounted into the service) starts one engine child per run request, is its parent and keeps its handle under a run token, gives it a wall-clock deadline of the start-up allowance plus the per-page allowance of the deadlines module (refused above the page ceiling), and ends it by that token only while the pid still has the start time recorded at spawn. The engine's exit code is never the result: the run succeeds only when an output file exists, opens, and has the page count of the input. The supervisor reads the PDF with the reader inside the image, so this repository parses no PDF content; it reports a damaged file, a password-protected file and a file with no text layer (a scan) as `pdf_corrupt`, `pdf_encrypted` and `pdf_scanned`, and the job fails with that code and no output.

The engine's translator command posts each string and the run token to a bridge that the worker serves on its address on the internal network. The bridge refuses a call whose token no handler registered or whose item is no longer the active attempt, and otherwise runs the string through the memo, the engine adapter and the acceptance check of the Markdown path, with a ledger pair per engine call and every write in the fenced write of the registered item. A refused answer, or one that lost a `{vN}` placeholder, is answered with the source text and stored nowhere. A string already in the memo is answered with no engine call, so a run that starts again after a kill repeats none of them. The output is written to the result store and named by `documents.output_key` as Markdown output is.

Cut from the tickets, on purpose, to ship the minimum that works end to end: no `runs` table and no worker-side reaper (the supervisor is the record: a new run of a job ends the earlier child of the same job before it starts, its own deadline ends a child whose worker died, and a restart of the service clears its work directory); no per-string block rows and no block claim (the memo claim already makes a string asked for at once one engine call); no separate `finalize` item for a PDF job (the `pdf-run` item stores the output and ends the job in one fenced write); no `packages/pdf` package; the page count is not known at admission, so the item and the job carry the deadline of the largest admissible document while the run is bounded by the deadline of its real page count; the post-engine steps (glossary, improvement) have a registered hook in the bridge and none registered; the memory and pid limits are configurable defaults, not measured values; the no-egress, hardening and kill scripts of the tickets are not written, the checks that were run are in the report of the lane.

The engine image runs as root inside its container, because the model and font cache baked into it is owned by root and unreadable to another user; every capability is dropped, the root file system is read-only and the work directory and the cache are volumes of the service's own. The worker has a fixed address on the internal network (`10.88.88.2`) so that the bridge listens on that network alone and not on the default one.

### Format port and the Markdown adapter

A file format is one directory under `packages/formats/src/adapters/<id>/` whose `index.ts` exports `adapter`, a `FormatAdapter { id, detect, toDocument, fromDocument, exportsTo }`. The generated barrel (`format-adapters` convention, `tools/gen/barrels.config.formats.json`) finds it; the registry detects by file name or MIME type and refuses an unknown file with `unsupported_type` and the list of accepted ids. The caller surface is two functions: `readDocument({ bytes, name })` and `writeDocument(document, { language })`. The conformance suite is exported (`runConformanceSuite`) for the next adapters.

The Markdown adapter is a line-based reader written for this package, with no Markdown library: a library parses to a tree and prints it back normalised, which cannot give the same bytes back. The reader keeps everything that is not translatable text in `meta.adapter.gaps` (the bytes between blocks) and each block's margins in its locator (`lead`, `trail`, per-line prefixes for quote markers and indentation). Writing joins gaps, margins and either the source text or the translation, so an untouched document is byte-identical and a translated one differs only in translatable text.

The model has one untranslatable kind, `code`, so front matter, fenced and indented code, HTML blocks, comments and link definitions are blocks of kind `code`; constructs outside the supported set stay in gaps as literal text. Inline code, link targets, autolinks, bare URLs, inline HTML and footnote references are protected spans inside the block text. A translation is made safe for its place on write: a heading or table cell stays on one line, a `|` in a cell is escaped, extra lines of a quoted paragraph get the quote marker.

The file is untrusted: 10 MiB size cap, block quote nesting cap of 100, a 20 s time cap checked while parsing, a NUL byte refused as `binary_in_text`, invalid UTF-8 refused as `invalid_utf8` (fatal decoder, never replacement characters). The reader is iterative and every inline search is bounded or remembered, so deep nesting and many links stay linear. Known gaps against full CommonMark: an empty list item (a marker with no text) is read as a paragraph, and a list continuation line is attached to the paragraph above it rather than parsed as a nested block.

### The reader is a CommonMark subset, and why it is not a library parser

The scanner recognises a subset of CommonMark with tables, front matter, task lists and footnote labels: block quotes and list items as a chain of containers that every later line is matched against (so a fence, an HTML block or indented code ends where its containers end, and indentation in columns is decided before a quote marker is taken off), fences, HTML blocks, indented code, link reference definitions of any number of lines, setext and ATX headings, tables, and the inline spans a translation must keep. Everything else stays in the gaps and is written back byte for byte.

A library parser that reports source positions (`mdast-util-from-markdown` with the GFM extensions) was tried because it would remove the class of defects where each scanner fix moves the defect to a sibling input form. It was measured on the adapter's hostile inputs, parser alone, and was not adopted. The parse is synchronous and cannot be stopped, so a super-linear case cannot be bounded by the parse time cap.

- The GFM footnote extension scans back through earlier events on every `]`. The review's input `'](a ('.repeat(k) + ')'` took 0.47 s for k = 4000, 1.8 s for 8000 and 14.6 s for 16000, and 200000 did not finish in 40 s; `'](a(](b '.repeat(16000)` took 20 s and `'](x '.repeat(16000)` 3.9 s. The GFM autolink-literal extension was quadratic on the same input.
- With those two extensions removed the core parser is still super-linear: `'- '.repeat(k) + 'x'` took 0.8 s for k = 1000, 2.3 s for 2000, 9.5 s for 4000 and 32 s for 8000; 1000 lines nested by indentation took 55 s; `'[a] '.repeat(8000)` took 3.3 s and `'[a]'.repeat(100000)` did not finish in 40 s; 100000 `>` did not finish in 40 s.
- Where it is linear it is slow: 200000 links (4.2 MB) took 17 to 26 s against a 20 s allowance in the hostile test.

Bounding it needs either refusals by heuristic (caps on nesting and on brackets per paragraph), which are hand-written recognition again, or a worker thread with a hard deadline, which does not fit the synchronous adapter port. So the scanner stays, and its scans are made linear with indexes built once per text (`inline.ts`) and a cache of failed title scans (`parse.ts`). The tests check growth at k and 4k for each hostile shape, not one size.

Known limit: exotic container nesting (block quotes and list items interleaved in unusual ways, lazy continuation lines inside them) may be classified differently from CommonMark. What keeps the product safe whatever the classification is the writer. A translation is written only when every protected span of the source block (code, link and image targets, reference labels, URLs, inline HTML, footnote references) comes back exactly, as many times as in the source, as the same scanner reads it in the translated text. Text that would start a new block is escaped unless the source block had that syntax at the same line. Blocks read as code, HTML, front matter or definitions are never offered for translation. A code block read as prose can therefore be offered for translation, but the writer still refuses a translation that changes a code span or a link target in it. The scanner has not been run against the CommonMark specification examples; each review reproduction is a named test in `review-fixes.spec.ts` and `review-r2.spec.ts`.

Closing note: review stopped after round 4. Round 4 closed three defects at their choke points: a closing fence needs at most three columns of indentation inside its containers, reference definitions are read on the leaf of their containers (after list and quote markers, on marker and continuation lines), and the nested-syntax exemption of the writer compares the complete marker (`#` against `##`, `-` against `*`, `1.` against `1)`) and refuses a translation that changes or drops it. The remaining risk is exotic container nesting outside the tested forms. What guards code and links whatever the reader decides is the exact protected-span check of the writer (every span of the source block back, exactly, as many times); the reproductions of round 4 are in `review-r3.spec.ts`. A line is a reference definition only when it is `[label]: destination` with an optional title and nothing else (trailing whitespace allowed); otherwise it is a paragraph and is offered for translation. Two limits are accepted by name: tab residue in container continuation lines (a tab that straddles a container's content column inside nested containers may be measured differently from CommonMark), and nested marker chains (the writer compares only the first marker of a nested chain such as `- - - x`, not every marker).

### The REST API for jobs creates a job in one request

`POST /jobs` takes the file as a multipart body and the languages as query parameters (`targetLanguage`, and `sourceLanguage`, which the intake requires until detection is built: an omitted or empty one is `source_language_required`, 400), requires an `Idempotency-Key` header and answers 202 with a `Location` header that points to the status resource. The file is streamed through a counting stream into the intake function (`intakeFile`), which is the only place that reads it, checks it and writes the job. `GET /jobs/:id` reads the status through the port (`getStatus(account, jobId)`) and `GET /jobs/:id/output` streams the output stored for the job (`getOutput(account, jobId, as)`); the `as` value goes to the intake unchanged. Another account's job and a job that does not exist both answer 404.

The idempotency key is not kept by the API. It is passed to the intake, whose transaction replays the same request under the same key and refuses a different one with `idempotency_conflict` (409), so two files of the same length under one key can never be taken for one request. A replay store in the API process would have been a second, weaker copy of that rule.

The API starts only when its configuration is complete. The two file store roots, the free-space floors, the engine address, the engine image digest and the models checksum are read through the slices of the configuration package; a missing or malformed value stops the start with the variable named, and there is no placeholder value. Both roots are opened before the server listens. The image digest and the checksum of `.env.example` are the pinned ones of this repository, and a test fails when the pinned files and the example drift apart. The intake receives the language list of the engine and nothing else of it. The two file store volumes are mounted at the configured roots in the API and the worker containers, and the images create the roots and give them to the runtime user.

A file that the multipart parser cut at its cap is refused at the stream boundary: the stream fails with `upload_too_large` instead of ending, so the intake never sees a prefix as a whole file and nothing is stored or written.

Operational refusals of the storage and engine packages keep their catalogue code and status (`storage_full` 507, `engine_unavailable` 503); their own messages are not shown.

The accepted trade-offs are:
- Listing jobs (`GET /jobs`) and cancelling a job (`DELETE /jobs/:id`) are not in this delivery.
- The separate upload route (`POST /uploads`) is not in this delivery; the file travels with the create request.
- The output route streams the file that `getOutput` of the intake package builds (the one rendition of a job is its own translated file, `md` for a Markdown job and `pdf` for a PDF job, served with its own content type; any other `as` value is `unsupported_rendition`); the status route reads the rows directly through the port.
- The status shows the source language and who named it. The flagged blocks, their reasons and occurrence counts and the improvement progress are not in the status yet; they need the records of the stages that write them.

### The web interface follows a job by its id and holds no session of its own

A person registers or signs in, picks a file, names the source language, names the target language and presses Translate (the source is required while the API does not detect it and answers `source_language_required`). The form creates the job (`POST /jobs`, multipart, languages in the query, an `Idempotency-Key`) and moves to `/en/jobs/<id>`. That page is the whole state of the job on screen: it asks `GET /jobs/:id` every 1.5 seconds until the state is final, so a reload, a shared link or a second tab shows the same progress. The server is the only record of a job. The browser keeps, in IndexedDB and never in localStorage, a short list of the translations it started (id, file name, languages, per account) and the last language pair, so the start page can offer a job in flight again and the form is pre-filled; signing out clears both. No token and no file content is stored.

The session is the API's httpOnly cookie. The page never sees a token: it sends the cookie along (`credentials: include`) and asks `GET /auth/me` to learn who is signed in. A page that needs a session sends a signed out visitor to sign in and brings them back afterwards; the `next` value is followed only when it is a path of this application. The browser needs the API origin at run time, so it reads it once from the web server's `/config` route, which the compose stack fills from `PUBLIC_API_URL`; that origin must be the one the API lists in `CORS_ORIGIN` and `USER_APP_ORIGIN`.

Every refusal is read into one failure model. The message and next step come from the shared error catalogue by code (`errorText` in `packages/shared-types`, which covers all twelve message fragments, because the HTTP lookup `describeError` omits the provider, runtime and translation fragments that a failed job can name). A code the catalogue does not hold is shown with its code and the server's own message. A request that gets no answer is a lost connection: the screen says so, keeps the last progress, retries with a growing pause and recovers by itself. A failed job shows the reason and next step of its `error_code`.

A retry of the same form after a lost connection reuses the idempotency key, so the API answers with the job it already made; any change of the file or a language takes a new key. The key is not renewed when the job is made either, and the form is locked from the press until the person changes the request or the request fails, so a second press while the page moves on replays the same request and never makes a second job.

The browser's list of translations belongs to one account. The session is asked again whenever a screen mounts or the window regains focus. The list shows a file name only for a job the API has just confirmed for the cookie (it answers a job to its owner alone); a job it refuses is dropped from the list and from the browser, and one it has not answered about is not shown. A new job is remembered in the background, after the page has moved on, under the account that was the same before and after a successful status request for that job, with a few tries when the proof could not be had. The rows of any other account are deleted only when the latest session check has answered (a cached answer after a failed check deletes nothing), the form is rebuilt when the account changes so one person's chosen file is never offered to the next, and signing out clears the list even when the API answers that the session had already ended. Two requests of one tab cannot prove who held the cookie between them; the display rule above is what holds the line. Only a 401 signs a person out of the screen: a 503 or a lost connection (the database restarting) shows the unavailable state, keeps the page and the list, and recovers by itself. Polling treats 408, 425, 429 and every 5xx as "not now" and keeps asking, obeying `Retry-After`.

The interface takes every element from `packages/ui`. Seven components were added there for it (`RootDocument`, `PageShell`, `Stack`, `Panel`, `Text`, `TextLink`, `Form`), each with its states, stories and contrast pairs. The application defines no element; its root layout returns `RootDocument`. The placeholder screens and their users, health and button code were removed.

The accepted trade-offs are:
- The interface is English only and its texts are constants next to the screens, not a message catalogue. The routes sit under `/en`.
- The file input offers Markdown and PDF by a list kept in the web feature, because the API has no route that lists the accepted formats. The list holds the extensions and media types that the Markdown and PDF adapters of `packages/formats` recognise by name. The API stays the authority: an unsupported file comes back as `unsupported_type`, and a PDF the engine cannot read comes back with a `pdf_*` code. A route that returns the format registry would let the form follow it. The PDF path is part of the combined product: its `pdf_*` codes are in `errorText` (the fragment `pdf.messages.json` is in the list there). A PDF translation through the browser itself has not been seen; the same upload and download through the API is covered by the end-to-end suite. A long job, a PDF above all, shows a note after 45 seconds that it keeps running on the server and can be found again in the list.
- The language lists are fixed in the form, for the same reason. An unsupported pair comes back as the engine's error.
- The API has no event stream, so progress is polling only. The stage and part fields, the flagged blocks and the improvement and glossary routes of the ticket are not shown, because the API does not serve them yet. The result shows the source language and whether it was given or detected, the improved block count and the low confidence warning.
- A YouTube link, the Markdown preview, the navigation, job panel and form field slots and the upgrade button of the ticket are not built.
- The screens are composed in `apps/web` from the interface package, not as screen components in `packages/ui/src/screens`, and there is no screen inventory, so the inventory checks of the ticket do not apply.
- The download is fetched by the page and saved from a blob, so a refusal of the output route is shown as a message. The API now exposes `Content-Disposition` to the web origin, so the saved name is the one the API gives; the job id and content type name it only when the header is missing. The same change lets the browser send the sign out `DELETE` across origins, which the API's CORS list refused before. Only GET, HEAD, POST and DELETE are listed: no route takes PUT or PATCH. The guard of the API refuses a session cookie that arrives with any other `Origin`, whatever the method, and tests pin that for DELETE, POST, PUT, PATCH and GET.
- The Playwright specs (`apps/web/e2e/translator.spec.ts`) run against a running stack (the real API and worker, the engine stand-in, a throwaway database) given by environment variables; they are not wired into CI or the compose stack.

### The MCP door is three tools on the intake port, with personal access tokens and a command for files

The server is `@nestjs/mcp` 1.0.0 on `@modelcontextprotocol/server` 2.5, the package the ticket names. It was checked before use: it declares NestJS 12 as a peer, builds with the CommonJS compile of this API, and answers on the Fastify adapter (the tests run it there, started as it ships). There is no deviation from the ticket's package. The endpoint is a Nest route, so the global guard runs on it.

The tools are `translate_document`, `get_translation` and `list_translations`, one provider class that calls the same `IntakePort` as the REST controller. `openOutput` is the one function that opens a job's output for both doors, and `problemOf` the one function that turns an exception into a code, message and next step, so a refusal reads the same on both. `list_translations` needed a read the port did not have, `listRecent(account, limit)`, an account-scoped query in `real-intake.ts` next to `readStatus`.

How a file travels. A model cannot emit a binary file as a tool argument, and a long text would not fit an editor's limit on a tool call or result. So the tool never carries a file: short text goes inline (`text`), and for a file on disk `translate_document` returns the `curl` command for `POST /jobs` with a fresh `Idempotency-Key`, the languages and `Authorization: Bearer $DOCUMENT_TRANSLATOR_TOKEN`. The command is what uploads the file from disk; the tool call sends nothing. The editors' agents have a shell and the person already exported the variable for the editor's own config, so the secret never passes through a tool answer. This is the ticket's default (upload URL, one command, same token) with the existing route in place of a new `POST /uploads`, which this product does not have. A result is the mirror: text up to 50000 bytes inline, otherwise (long or binary) a `curl` command that downloads `/jobs/<id>/output` to a file under a plain name derived from the stored one. The product translates Markdown and PDF; any other type, plain text included, is refused with `unsupported_type`. A PDF is a binary file, so it travels only by the two commands: the upload command takes a `.pdf` like any other file, and the result of a PDF job is never put inline (its content type is not `text/`), it always comes back as the download command with the content type `application/pdf` and a `.pdf` file name. The `text` argument stays for Markdown and plain text, since a model cannot pass binary bytes in it.

Review round 1 changes: the text start tool derives its idempotency key from the account and the request (plus an optional `request_id`), so an editor that repeats a call gets the same job, and a repeat answers the job's current state; every tool runs under one deadline (`MCP_CALL_TIMEOUT_MS`, default 30000) that ends a stalled call as the tool error `intake_unavailable`; the inline result carries a notice that the next block is document text, not instructions; the scheme and host written into a command are validated, and the saved file name is reduced to plain characters.

Personal access tokens are the smallest version that lets a person get one without the web interface: table `access_tokens` (hash, prefix, name, expiry, revocation), `Auth.createToken`, `resolveToken`, `revokeToken` and `listTokens`, and the routes `POST /tokens`, `GET /tokens` and `DELETE /tokens/:id`. The guard accepts `Authorization: Bearer dtp_...` for the user audience as a second credential, so the MCP endpoint and every user route resolve a token through the same function as a session; a token is read from the database on every call, including the block state of its account, with no cache. Token management needs a session: a token calling `/tokens` is refused with 401. A 401 carries `WWW-Authenticate: Bearer`. Tokens expire after 30 days and are 256 random bits behind the fixed prefix `dtp_`; the plaintext exists only in the create response.

Cut from the ticket, in favour of a working minimum:
- No `last_used_at`, no per-token rate limit, no limit on the number of tokens and no tokens screen (DT-049 A5 and A6, DT-048). A rate limit per token is the open item that matters most.
- The start tool's input schema is written in the tool file, not derived from the intake request schema, because the intake package has no request schema object, only a TypeScript interface. A field added to the request needs one line in the tool.
- No YouTube link input: the intake has none. No separate upload route and no scanner of the `mcp` boundary in `tools/docs/contracts.mjs` beyond the contract fragment.
- One provider class instead of one file per tool and a generated barrel of tools.
- The list tool is the last 1 to 50 jobs, with no paging.
- The 20000-token output limit of the ticket is a byte limit, 50000 bytes, configurable.
- The handshake is tested with the official client at the version it negotiates by default, not at every advertised protocol version.
- The source language is optional in the tool schema as the ticket asks, but the intake refuses a call without it (`source_language_required`) because detection is not built; the tool description says so, so the model supplies it.

Proof. `apps/api/src/mcp/live.int.spec.ts` starts the built API, the built worker and the engine stand-in (`services/engine-stand-in`, DT-074) as separate processes on a throwaway migrated database and drives the endpoint with the official client library: no token and a wrong token (401 with the bearer challenge), a document translated through the three tools, a file sent with the returned command and its result read back, another account's job (the answer equals the answer for a missing job) and an unsupported file (tool and command, both `unsupported_type`). The same stack was also driven by Claude Code 2.1.346 from the recipe in the README: it listed the tools, uploaded a file with the returned command, polled `get_translation` and received the stand-in's marked text. The spec builds the API and the worker if their `dist` is missing, since the built output is not in git.

The mutation that matters for the account rule: replace the account of the request with a fixed one in `guarded` and the foreign-account test and the concurrent-calls test fail.

### Accounts, sessions and the administrator role

Accounts and sessions live in `packages/db` (migration folder `20261211120000_accounts`, dated after the core folders) and are read and written by `packages/auth`. `accounts` holds the email (unique ignoring case), the password hash, `role` (`user` or `admin`, default `user`) and `blocked_at`. `sessions` holds the SHA-256 of the session token (never the token), the account, the audience (`user` or `admin`) and the expiry. `jobs.account_id` now references `accounts`, so a job cannot belong to an account that does not exist; the shared test fixture of the core model creates the account first.

One function decides who is calling: `Auth.resolvePrincipal(token, audience)`. It hashes the token, finds the session, refuses an expired session or one of the other audience, and checks the block state of the account. `blockCheckIntervalMs` (default 0) bounds how long a negative answer may be cached; a block is never cached, so a lifted block is seen at once and a block is seen on the next check. A database error is never read as permission: the guard turns anything that is not an `AuthError` into 401.

The API applies it through one global guard (`APP_GUARD`) that is default-deny. A route is public only if `METHOD pattern` is in `PUBLIC_ROUTES` (health, registration and the two sign-in routes), matched on the route pattern, not on the raw URL. A new controller route therefore needs a session without its author doing anything, and a test walks the route table to prove it. The guard also holds the origin rule: a request that carries a session cookie from an origin other than the configured one of that audience is refused with 403 `origin_not_allowed` before the session is looked at, and the CORS response headers are stripped from that answer.

The role is read from the database on every administrator check. `bindPrincipal` records the role reader of a principal in a `WeakMap` outside the object, and `requireAdministrator` reads the role through it each time, so a demoted administrator loses access on the next call although the session is still valid, and a hand-built object with `role: 'admin'` is refused because it has no reader. Administrator sign-in checks the password first and the role second, so the answer does not tell a stranger which emails are administrators.

Owned queries (`getJob`, `listJobs`, `listDocuments`, `listJobEvents`) take the account id as a required first argument and put it in the WHERE clause; a job id alone cannot read a row. Another account's job is "not found", never "forbidden".

Sign-in is rate limited per account and per address in a sliding window with an injected clock, and the check runs before the password is hashed or compared, so a locked account costs no password work. Passwords are hashed with scrypt; an unknown email is checked against a dummy hash so the two failures take the same time and give the same error.

The first administrator is created by `create_first_admin(email, password_hash)`, a `SECURITY DEFINER` function that takes an advisory lock, returns nothing if any administrator exists and inserts otherwise. `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD` are read once at start; both absent logs one line and creates nothing. The repository ships no default password: `.env.example` has the two names empty and `compose/api.yml` does not repeat them (they arrive through `env_file`).

The application role has column-level grants only: it reads `accounts`, inserts `id, email, password_hash, created_at` and cannot write `role` or `blocked_at`; it reads, inserts and deletes `sessions` and cannot update one, so an audience cannot be changed after the fact. Promotion, demotion and blocking are done by the migrator or by an operator, not by the API. The grants name the role through `public.dt_app_role()` like the core migrations.

The old `/api/auth/*` routes and the legacy session guard of the placeholder module are removed; the routes are `/auth/register`, `/auth/session` and `/admin/session` with the cookies `dt_user_session` and `dt_admin_session`. The legacy `custom.ts` of the auth package stays, because its own unit tests still cover it. Two legacy API tests that used the old routes (`server.test.ts`, `accounts-require-session.test.ts`) were rewritten to use a fake `Auth` and the new cookie, and `registration-claim.test.ts` was removed with the code it tested.

The mutation of removing the advisory lock from `create_first_admin` survived the concurrency test of the ticket, because four starts hash their passwords for different times and rarely meet inside the function. `first-admin-lock.int.spec.ts` holds the lock from another connection and shows the function waits; with the lock removed that test fails.

### One intake function for a file

`packages/intake` exposes `createIntake(deps)` and one function, `intakeFile(account, input)`, that both doors call. Every call takes the authenticated account first. A door holds no rule of its own: the blocked-account check, the type and size checks, the language checks, the plan limit and the idempotency rule all live here.

The order is chosen so that a refusal leaves nothing behind. Everything that needs only the bytes in memory runs first (account not blocked, read within the server ceiling, not empty, a known type, the plan's size limit read through `limitsFor` and checked on the streamed byte count before any parser runs, then the file read into a `Document`). A request already accepted under the same key is answered next, before any dependency call (languages, plan, store): a full store, a changed plan or a down engine cannot fail a replay. A refusal of a new request after that lookup (storage, plan, languages, engine) first looks the key up again, so a matching request that lost a race with a committed one returns that job. For a new request the languages on the engine's list are checked, then the bytes are stored, and one READ COMMITTED transaction takes the account lock, looks up the idempotency key again, admits the job with `admitJob`, checks the file's size against the limits `admitJob` returned (the same snapshot written to `job_limits`, so a plan change during the upload cannot admit a file above the limit the job records), and writes the job row with its deadline, the limits it was accepted under, the upload row (which carries the id of its job, so a replay returns the upload it was admitted with), the document with its blocks, and the first queue item (`prepare`). If the transaction fails for any reason the stored file is deleted again.

The owner reads a job through `getStatus(account, jobId)` and `getOutput(account, jobId)`. Both query with the account in the condition, so another account's job and a missing job give the same `job_not_found`. `getOutput` answers `output_not_ready` unless the job has succeeded, and writes the translated file from the stored blocks in the format of the upload; the download name is `translated-<target>.<extension>`, because the sender's file name is not stored.

A `ReleasedFile` can be built only by the release gate: its constructor needs a token that never leaves the gate module.

The accepted trade-offs are:
- A process killed between the file write and the transaction leaves one file with no row and no owner. This window is a known limit owned by DT-067 (recovery of uploads left behind by a kill); the upload row is written together with the job, which keeps a refusal free of leftovers, at the price of this window.
- The upload row is written together with the job, so the states `receiving` and `rejected` exist in the table but are not used yet; a refused file leaves no row at all.
- Not in this delivery: `listJobs`, `cancelJob` and an upload reader. Acceptance criterion A6 stays open for them; the minimal end-to-end product reads a job by its id, and a job runs to its end or its deadline.
- Not in this delivery: upload history (a row written before the file, with rejected and receiving states). Acceptance criterion A5 stays open for it; a refused file leaves no row.
- A3 deviates: an omitted source language is refused with source_language_required, because detection is not in this delivery.
- Not in this delivery: detection of the source language. A request without one is refused before anything is stored with `source_language_required` (400), because the job would otherwise fail later in prepare.
- Only the Markdown and PDF formats and file uploads are wired in; the extension directories for source kinds, request fields and renditions, the read side and the quarantine state machine are later tickets.

### Branding and the interface

Branding without the company's files. The interface looks like it belongs to Stark through one tokens file, `packages/ui/src/tokens/tokens.ts`, and ships nothing the company has not licensed to us. The company's terms reserve its name, marks, logo and "look and feel" and the site publishes no brand guide, so the tokens are our own choice informed by what its public pages showed on 2026-12-10 (a dark default, a neutral palette, pill buttons, 16px cards). There is no logo file: the name is text, and the footer says "Not affiliated with Stark Future". The report with its sources is `docs/research/branding/branding-research.md`, the observations and our choices are separated in `docs/design/brand.md`.

Typeface. The company's own typefaces are served from its site with no open licence, so Montserrat (SIL Open Font License 1.1) is used, with the Latin and Cyrillic subsets of the weights 400, 500 and 600 served from the package and its licence file next to them. The Ukrainian sample was rendered in six candidates under open licences (Montserrat, Manrope, Onest, Inter, Geologica, Golos Text); all six covered it. Figtree, which the research suggested, has no Cyrillic subset and was dropped. The choice among the six is a visual judgement: Montserrat is the most geometric, which is closest to the wide, tracked capitals of the company's labels. Glyph coverage is not a judgement: a test reads each font file with a font parser and checks the 33 Ukrainian letters in both cases and the apostrophe for every weight the tokens use.

One stylesheet. The package stylesheet `packages/ui/src/styles.css` is generated from the tokens and is also the configuration of the utility framework (Tailwind 4 is CSS first, so its theme is the stylesheet). It resets the framework's default colour, font, size and radius namespaces, so a utility such as a palette colour does not exist, and a test fails when the stylesheet declares anything that is not a token or when it is stale against the tokens.

Dark only. The first version has the dark theme only; a light theme is an open question of the ticket and is not built.

Contrast. The observed red `#ff1717` has a ratio of 3.98 to 1 on `#242424` and fails for small text, so small error text uses `#ff6b6b` (5.59 to 1). `pnpm nx run ui:check-contrast` printed 39 pairs for the ten components, the lowest being 3.34 to 1 for a failed progress bar fill (a non-text part, needs 3) and 4.94 to 1 for warning text on a surface (needs 4.5).

Test runner. The package tests with Jest and the swc transform like the other packages: the project's test configuration is Jest, and a package that tests with Vitest is refused by the test runner of this repository. The font parser is an ES module, so the specs call it through a small script, `packages/ui/scripts/font-coverage.mjs`, instead of importing it.

The entry gate of DT-002 does not exist yet. Until it does, the files of this ticket (62 text files of `packages/ui`, `docs/design`, `docs/research` and the sample-paths fragment) were searched for every term of the deny list with a literal, case-insensitive substring search, and for machine paths: 0 matches. The font files are binary and were not searched; their names and the package they came from are recorded in `packages/ui/fonts/LICENSE` and here (`@fontsource/montserrat` 5.3.1).

The lockfile gained the `packages/ui` importer, which the new workspace package needs. It is outside the paths this ticket owns and is its own commit.

### Accepted translation check

The package `packages/accepted-translation` is the one door through which a translated text reaches a block. `acceptTranslation({ block, language, sourceLanguage, text })` returns an `AcceptedTranslation` or a rejection; the class constructor needs a module-private token, so the function is the only producer, and a rejection's `retry(text)` calls the same function against the same block. `attachAccepted(document, accepted)` is the only way a stage writes the text into the document model; it refuses a block whose source text differs from the one the check compared. The package imports only the document model and the config package (a spec reads its imports).

The check compares, as multisets and so independent of order, the numbers, unit symbols, identifiers (a name with a digit, a version, snake case), URLs and addresses, code spans, placeholders and tags, the stretches the adapter marked as protected spans, and the Markdown structure markers (heading level, list and quote markers, table pipes and separator row, fences, `**`, `__`, `~~`, link and image syntax). An empty answer, the source copied back and an answer in the wrong script are refused, and so is a length outside the ratio bounds. Every refusal carries a reason code and a `{message, next_step}` pair, and lists per class what is missing and what was added.

Numbers are read by the convention of each side's language from one table (English `.` decimal and `,` thousands, Ukrainian `,` decimal and space thousands, German `,` decimal and `.` thousands) and compared by value; a source number copied unchanged into the target is accepted; a pair with a language outside the table compares numbers as written. Unit symbols must survive as symbols; spelled forms are not recognised, so `km` answered as the Ukrainian word for kilometre is refused. This is the default of the ticket and stays until the quality run says it rejects many good translations.

Number matching is polynomial whatever a user puts in one unit: a source number may be satisfied by a copied spelling (several target tokens when the target convention splits it, such as `0.234` read as `0` and `234` in Ukrainian) or by an equal value. One deterministic pass first turns each multi-token copied spelling into a single composite target unit (longest first, then leftmost, overlapping candidates dropped); the rest is a bipartite matching by augmenting paths, and acceptance needs every source number and every target token matched. A pinned timing test runs the worst 150-character unit (25 copies of `0.234`, faithful and corrupted) and a 200-number document, both under 200 ms. Known limit of the deterministic pass: where one target spelling could be read either as a copied composite or as separate tokens that other source numbers need, the composite wins.

Known limits of the number and URL check, each fails closed:
- A composite copied spelling wins over separate tokens: when one target spelling could be read as a copied composite or as separate tokens that other source numbers need, a faithful text of that shape may be refused and the block kept as source.
- Whitespace right after `](` in a link target is not read as a link destination by the extractor; the writer's exact protected-span check still guards link targets.
- The unit symbol K (kelvin) is not checked, because a bare `K` is too ambiguous to read as a unit.
- A leading decimal separator (`.5`, `,5`) belongs to the number's raw text in every locale; it has a numeric value only under the convention's own decimal sign, so a copied spelling matches itself and a localized one matches by value.

Length ratio: the thresholds are absolute, floor 0.6 and ceiling 1.6, judged only for an input of at least 40 characters, with an empty answer refused at any size. They are working values and marked unverified in the config slice `packages/config/src/slices/translate.ts`, the only place that defines them (with the low-confidence share, 0.2). The record 0019 proposes fractions of a per-pair reference ratio, but says the method to establish that reference is not measured, so this ticket keeps the absolute bounds of the research report. The ratio only catches fragments and runaway repetition that keep every digit; the digits check is the main guard (176 of 183 failing rows of the sweep).

Known limits, kept visible in the specs: a spurious word between kept digits (`NIST AI 100- 1`) passes, and a word added next to a kept number (`port 3000 seconds`) passes.

A translation enters a document only as an `AcceptedTranslation`. The document model no longer exports its raw `attachTranslation` from its main entry; it is exported only from the subpath `@document-translator/document-model/unchecked`, and the only production importer of that subpath is `attachAccepted`. A spec in the package reads every production file of the repository and fails when another one imports it. Building a document with `createDocument` from stored translations (the reader of a saved document) stays open, because it restores values that were stored earlier.

A signed number keeps its sign. U+2212 is always the sign of the number that follows it, also after a letter (an `x`, then U+2212, then `10`); a hyphen-minus is a sign when it follows the start, whitespace, an opening bracket, a quote or an operator, and a hyphen after a letter, digit or closing bracket is range or identifier punctuation. Any whitespace (space, NBSP, thin space) may stand between the sign and the digits, and a `+` against a `-` before the same digits is a changed number. A number's value is compared as an exact decimal string with no floating point: insignificant trailing fractional zeros and insignificant leading integer zeros drop (`1.50` and `01.50` equal `1,5`). A target number satisfies at most one source number, and the check looks for the assignment that satisfies the most source numbers (a copied spelling never costs another number its match; the search is bounded per group of numbers that compete for the same target tokens). A URL keeps a closing parenthesis its own path opened, and a URL inside explicit delimiters (an autolink `<...>`, a Markdown link target) keeps every character it holds, a final `!` or `?` included.

Units: the separator between a number and its unit symbol is any run of whitespace (space, NBSP, thin space, narrow NBSP). The unit list holds the pressure (Pa, kPa, hPa, MPa, GPa, bar, mbar, psi, atm, Torr, mmHg, inHg), force, electrical, energy, volume and temperature (degree C, F, K) symbols with their prefixes. Known limit: units outside the list are not checked, and a bare K (kelvin without a degree sign) is not in it; an unlisted symbol changed or dropped passes.

Enforcement of the checked door: the import-graph spec over the production files (`boundary.spec.ts`) is the guard of the `unchecked` subpath. A direct import of that subpath, or of `createDocument` with stored translations, is exactly what the spec forbids for production code; the document model cannot depend on the accepted-translation package (the check needs the document model, so the reverse dependency would be a cycle), so the document model cannot enforce acceptance itself. The reader of a saved document restores values that were stored earlier and stays open on purpose. The thresholds have no default: `startThresholds` reads all four at start-up and a missing one stops the start naming the variable; `.env.example` still carries the working values.

### The engine stand-in is a dependency-free container that takes the engine's name

The stand-in is one Node file in a `node:24-alpine` image, pinned by digest like the other Node images. It answers `GET /health`, `GET /languages`, `GET /spec`, `POST /translate` and `POST /detect` with the language list and the software version of the stub engine, and answers a translation with the input behind the marker `[stand-in <target> <native>] `, where `<native>` is the target's own short name (the Cyrillic letters U+0443 U+043A for `uk`, `de` for `de`, `en` for `en`, the code itself for any other), so that an answer for a Cyrillic target passes the product's script check of accepted translations. The same input and target always give the same output. A translation waits 2 ms per 100 characters of input (at most 2 s), because the adapter contract test aborts a large request 20 ms after it started and a stand-in that answers every size at once would finish first.

The compose override `compose/overrides/engine-stand-in.yml` adds the service under the network alias `translate-engine`, so `TRANSLATE_ENGINE_URL` is unchanged, and puts the real engine in the profile `real-engine`, so it does not start. The stand-in publishes no port and sits on `engine-internal` only; the control routes under `/_stand-in/` are therefore reachable from the services on that network and from nowhere else. The control routes are not authenticated: the network is the only protection, which is why the override never maps a port.

A failure is scripted with `POST /_stand-in/script` (a status from 400 to 599 with an optional `Retry-After`, a hung response, or a delay, each for a number of matching requests). Scripts live in memory and are lost when the stand-in restarts.

The request log is a file of JSON lines on the volume `engine-stand-in-data`. It survives a restart of the container; a line cut off by a kill is dropped when the file is read. Every engine route is logged, including the health probes, so a reader that counts translations filters with `?path=/translate`. A request body is stored only when it is at most 4096 characters long.

The adapter contract test is the test file of the engine package, run unchanged. Its jest config replaces the one module that starts the real engine with a module that builds and starts the stand-in container, so a change of the contract that the stand-in does not follow turns the run red.

The API has no translation route yet, so the stack script sends the fixture to the engine address from inside the API container instead of through the API. `stack.sh` therefore claims only that the stand-in starts under the engine alias and answers the fixture with exactly `[stand-in uk <native>] <fixture>`, with the native name of `uk` as above, and that the default stack lists no stand-in. A2 (the fixture through the public API) is proven by the conductor's end-to-end run of the integrated stack, which is outside this branch.

The stack script generates its compose project name per run (epoch, process id and random digits) and refuses `STACK_PROJECT`, so two runs never share a project and the cleanup only ever targets its own; as a second guard it refuses a project that already has a container or a volume, and registers its project-wide cleanup only after that check. When the log file ends in a torn line, the stand-in terminates it with a newline at start, so the records appended afterwards parse after the next restart.

### Plans and the limits of an account

Every account is on one plan. A plan is a row of `plans` with a name and four limits: the largest PDF in bytes, the largest text file in bytes, the largest page count and the number of translations an account may have in flight. The migration (folder `20261211130000_plans`, dated after the accounts folder) seeds `free` with 26214400 bytes, 170000 bytes, 400 pages and 2, and never changes or re-inserts a row on a re-run. `accounts.plan_name` defaults to `free` and references `plans`, so an account created without a plan is on `free` in the statement that creates it, and a plan that an account uses cannot be deleted. The application role reads plans and cannot write them and cannot change the plan of an account: a plan changes in the database by the migrator or an operator, and no route changes one.

Limits are read in one place, `packages/plans`. `limitsFor(accountId)` returns the limits of the account's plan and reads the database on every call, with no cache. `limitsOfJob(jobId)` returns the limits stored for a job in `job_limits`, written once by `storeLimits` in the transaction that accepts the job; it never reads the plan, and a job without stored limits is an error, not a default. A change of a plan applies to the next job and never to a job already accepted. `job_limits` is insert-only for the application role.

`admitJob(tx, accountId)` runs inside the transaction that inserts the job row. It calls `public.lock_account_for_admission`, a `SECURITY DEFINER` function that takes `FOR NO KEY UPDATE` on the account row (the application role has no update privilege on `accounts`, so it cannot lock the row itself), reads the plan limits through `limitsFor`, counts the account's jobs in `received`, `checking`, `queued` and `running` in a fresh statement, and refuses with `translations_at_once_limit` when the count is at the plan's value. The lock makes admissions of one account take turns, and each later one sees the rows the earlier ones committed. `admitJob` refuses to run in a transaction that is not READ COMMITTED (error code `isolation_not_supported`), because at a stricter level the count would use a snapshot taken before the wait and miss the admissions the previous lock holder committed; the property is enforced in the function, not left to the caller. The lock is the weaker "no key" form on purpose: inserting a job row takes a key-share lock on the account row through its foreign key and is not blocked by it.

Every refusal that names a limit is built by `limitRefusal(limit, limits)`, which fills `detail` with the limit, its value for the account's plan and the plan name, and takes the message from one catalogue in `packages/shared-types`. `PlanLimitError` is not exported as a value, so no other code can build a refusal with a value of its choice. A marked enforcer file that holds a limit code as a string, that names `PLAN_ERROR_CODES`, `planErrorMessage` or `PlanLimitError`, that does not call the reader its marker names (the reader must be the one imported from `@document-translator/plans` or a member call, and a local declaration of the same name fails), or whose marker cannot be read in any layout the repository formatter produces, fails the architecture check in `packages/plans/src/surface.ts`. The check reads text, tokenizes it so that comments and strings do not count as calls, and does not handle regular expression literals.

The settings route `GET /account/settings` returns the e-mail, the plan name and the four limits. The e-mail comes from `Plans.emailOf`, an addition to the reader surface because neither the session principal nor the plan rows hold it.

The two start-up hooks read every plan through `allPlans()` and compare the page limit and the text limit with the page ceiling and the text file ceiling of the deadlines configuration; a value equal to its ceiling passes, and a larger one throws a `PlanCeilingError` that names the plan, the limit, the value and the ceiling. The generated start-up barrel does not exist yet, so the hooks are called by tests only and wiring them into the process start belongs to the ticket that adds the barrel. The API builds its `Plans` in `index.ts` and passes it to `buildServer`.

### Where the agent earns its place: repairing flagged blocks

One stage uses the OpenAI Agents SDK: the repair of units that the deterministic checks flagged, after the engine and before the result is stored (`packages/improve`, a post-engine step of the translation stage). The engine translates each unit without its neighbours, so what is wrong with a flagged unit differs from unit to unit: one needs the sentences around it, one needs to see how the same term was rendered earlier in the document, one only needs a candidate tried against the check. A plain completion would be handed all of that every time. The agent asks for what the unit needs through four tools (`get_neighbours`, `lookup_term`, `check_translation`, `propose_edit`) and the number of turns varies with the unit; a unit the engine got right is never sent, so most units cost nothing. Where an agent would be an expensive `if`: the translation itself (the engine is free and local), language detection, and the accept or reject decision, which stays code (the acceptance check), because a model must not decide whether its own output is good.

An edit is also judged for the names the engine carried over: a capitalised word of the source that stands unchanged in the machine translation must stand unchanged in the edit, because the unit check compares numbers, identifiers and markup but has no notion of a name. When the machine translation is the source copied back, a word that only starts a sentence (also after a quote, a bracket or a block marker) is not counted, because every sentence of a repair of an untranslated text starts with a word that must change; the consequence is that a person's name in the first position of such a sentence is not protected. The rule is deliberately strict in the other direction: for a source language that capitalises nouns, an edit that translates such a noun carried over by the engine is refused. The record of an improvement never makes a unit unwritable: a NUL character and a lone surrogate are removed from every answer of the provider at the gateway, before it is settled, stored or executed, so that a paid answer is always storable and a replay sees what the paid run saw, an edit that contains a NUL is refused, the insert of the record runs under a savepoint so that a failing record statement leaves the unit's own write intact (the improved count follows the unit result, and a job event with the note `record_unavailable` says that the record is missing), and the wait for the stored turns is bounded by the run limit (`turn_store_unavailable`). The query itself is not cancelled: with the table locked, each abandoned read keeps a pooled connection until the lock goes away.

What reaches the agent: a unit whose engine answer failed the acceptance check, and a unit the engine returned unchanged although it has at least three words and twelve letters. A model edit becomes the unit's text only when the same acceptance check passes it, and the step judges the edit once more before returning it. Everything the model reads is document text, and the instructions say so; the tools are read-only over the document and reach no network or file.

The step runs through the model gateway, so the guarantees are the gateway's: each turn is one reserved and one settled ledger row under the stage `improve`, the per-document cost cap applies before a request leaves, and the network guard holds in tests. The SDK is given a model object that is an adapter over the gateway (`createGatewayModel`), tracing is off, and no OpenAI client is built outside `packages/llm`.

No double billing on a retry: turn k of a unit is logical call k of the ledger, and a turn's stored answer, a paid refusal included, is written in the same fenced write that settles its call. A unit delivered again replays the stored turns from the table `improve_turns` (a stored refusal is replayed as the same failure) and sends only the first turn without one; a unit that already finished is not run again at all. Two exposures remain, both bounded by the cap. A request that left the process and died before its answer was stored is asked again as a new attempt and may be billed twice by the provider. A worker that lost its item between its reservation and the dispatch of the request still sends that one request: the ownership check and the network send cannot be one atomic step, and the write that would settle it is refused. A unit whose engine answer was refused by the check is not kept in the memo, so a delivery after a death during the repair asks the engine again (the engine is free and local). The request carries no idempotency key, because the provider adapter does not send one and whether the provider honours one has not been measured.

Failure never hangs or fails the job: a provider 5xx, a timeout, a refusal, the cap, a turn limit (`TURN_CAP_PER_BLOCK`), a run time limit and a missing `OPENAI_API_KEY` each end the step with the machine translation in place, a row in `improvements` with outcome `skipped` or `kept_engine` and the reason, and a job event of kind `improvement`. A unit whose engine answer was refused and that the agent could not repair keeps its source text with the usual `kept_source` mark. With no key the stage is skipped visibly: the records say `provider_not_configured`.

Cut from the ticket: the glossary tool and its port, the document-level term sheet (the agent reads earlier sentences instead), the route `GET /jobs/:id/improvements` and the result screen, the PDF path, the declared `improve` item kind (the step runs inside the unit item, which already waits for it), detectors for mistranslated names and table cells, `AcceptedTranslation` as the type of the edit (the unit check function is used, which is the same check), the fenced refusal tests of a paused worker, and the idempotency probe. The live check against the real provider is a manual jest file (`packages/improve/live/smoke.live.ts`, run with `smoke:live`, a one-cent ledger cap) and has not been run.

### One role per document, kept apart by a check

Each project document answers one kind of question: the rules for agents, the brief, the patterns, the technology list, the architecture onboarding, the contracts, the decision records, the index, and the digest. `node tools/docs/check.mjs` fails when one starts doing another's job: a memory file that carries a status word, an index with a narrative paragraph or a command block, a rules file that copies the routing table, a README section on architecture or decisions that grows into the essay. The thresholds and word lists are in `tools/docs/roles.json`, so a limit is one line to change and one line to remove in a test of the check. `pnpm run check:product` runs it through `tools/docs/product-check.mjs`.

Three files are derived and never edited: `memory/techStack.md` (the declared version ranges of the workspace manifests, not the resolved versions of the lock file, so the file moves only when a manifest does), `CONTRACTS.md` (assembled from one fragment per boundary under `docs/contracts/`, owned by the work that builds the boundary) and `OVERVIEW.md` (the first paragraph of each memory file, the contract names and the ADR index). Each has a `--check` that fails on a hand edit.

A boundary whose fragment is missing is pending while the decision fragment of its owner does not exist, and fails from the commit that adds that fragment. The same rule makes the links to the runbook and the diagrams in the index pending, and leaves the README unjudged until the decision fragment of its last owner exists. The cost: a boundary whose owner never writes its decision fragment stays pending, so each owner has to write that file, one line when it has nothing to record.

The `.aiignore` check compares the two ignore files by their comment-headed groups: a group whose comment says secrets or build output in `.gitignore` has to be listed in `.aiignore`, and a secret group of `.aiignore` has to be in `.gitignore`. A group with no comment of its own takes the comment of the group before it, and a comment that mentions a token or a credential counts as a secrets comment. A pattern put under a group whose comment names neither is not compared.

The line limits (an index paragraph, a README section) count real length, a line wrapped at 120 characters (`lineWidth` in `roles.json`), because the repository writes one paragraph per line. A contract fragment is judged on the number of lines it copies from its specification in all runs together, and on the test name it cites being present in the cited file.

Entry gate, run with the deny list supplied on the files this change adds (`node tools/adr/entry-gate.mjs memory docs/README.md docs/decisions OVERVIEW.md CONTRACTS.md AGENTS.md .aiignore tools/docs`), exit code 0:

```
entry gate: no findings
```

## What was cut or left outside

- Observability stack and deployment pipeline. I already operate an external read-only observability plane and a delivery pipeline with a health-gated blue-green cutover for my other services. Neither is shipped here. This repository exposes structured logs and health endpoints, and the runbook in `docs/runbook/README.md` lists the queries that answer what is stuck and what was spent. There is no metrics endpoint and no alert rule in the repository, and no test shows that one trace id links the log lines of a request across the API and the worker, although the log format has a `trace_id` field.
- Scanned PDFs. A PDF with no text layer is rejected with a specific message. The PDF engine has no OCR, and the one project that visibly translated a scan was dropped to keep one engine and one licence story.
- OAuth for MCP clients. A personal access token is used; see the section above.
- Speech recognition for videos without captions. The service translates captions that exist.
- A hosted fallback translation engine for weak language pairs. The engine runs locally, and a weak pair is reported to the user as weak.
- Linking one's own video through the official YouTube API with the owner's consent. It is the answer to the cloud address problem and is a separate piece of work: an OAuth consent flow and a registered application.
- Chat about a translated document. It is outside the brief; the model stage the brief requires is the improvement of flagged blocks. Chat did not ship: the gateway accepts the stage `chat`, and no route or worker code calls it.
- Changing glossaries beyond the choice between the system glossary and the account's own: adding a term straight into a shared glossary, changing a value in one's own copy that keeps following the original, and approval of additions by an administrator. Described as backlog tickets.
- Paid plans. Limits belong to the account's plan and the settings screen shows them; the button to get more is present and inert. The page behind it and a monthly subscription are backlog tickets.
- The administrator application beyond its first screen. Accounts and roles, jobs, usage and cost, the system glossary and settings are backlog tickets, and they wait for a market study: without it there is no basis for choosing what the usage screen should count.
- A mobile layout. The interface is built for a desktop width.
- A market study of this product: competitors and why the market would care. A backlog ticket.
- Translation by page ranges for PDF. Measured: nearly the same output at twice the time, and a killed run leaves nothing to resume, so a PDF is one unit of recovery and a repeat is made cheap by the memo of engine requests.

The list above was written for the full product, and several of its items describe a decision with no code behind it in this delivery: the rejection of scanned PDFs, the personal access token, the plan limits shown in an interface, the administrator screens. The part below, "Scope of this delivery", is the list of what is cut, and it takes precedence.

### The model repair stage does not run on a PDF, and the PDF network range is a setting

The repair stage of the Agents SDK (`packages/improve`) is a step after the engine in the Markdown unit stage. It reads the persisted units of the document (the neighbours of a unit, the earlier sentences for a term) and writes its record in the same fenced write that settles the unit. The PDF bridge has a hook for steps after the engine (`postEngineSteps`) and none is registered. Wiring the stage there was looked at and left out: a PDF string has no unit row, no position and no neighbours in the document tables, and the bridge answers the engine inside a call that has its own deadline, so the stage would need its own record of strings and its own place in the run's fenced writes. That is a design, not a small change, and a half-wired stage that calls the model without a record would break the rule that every model call is reserved and settled. So a PDF string that fails the acceptance check stays in the source language and is counted in `low_confidence_count`; no model looks at it.

Markdown and PDF are the two formats of the product. Plain text is not a format: a `.txt` file is refused with `unsupported_type` on every door, the MCP tools included, and the tool texts say so.

The PDF engine's internal network has a fixed address range so that the worker can listen on a known address on that network alone and not on the default network. A fixed range means two stacks on one host clash. Letting the worker find its own address was looked at and not done: the container has an address on every network it joins and nothing in it says which of them is the internal one, so a guess could put the bridge on the default network. The range is therefore a setting with the old value as its default: `PDF_NETWORK_SUBNET` (`10.88.88.0/24`), `PDF_NETWORK_WORKER_ADDRESS` (`10.88.88.2`) and `PDF_NETWORK_AUTO_RANGE` (`10.88.88.128/25`, so that no container without a fixed address can be given the worker's), read by the compose files only and checked together by `tools/submodules/pdf-network.mjs`. They are not in `.env.example`, because compose reads a project `.env` for interpolation and a copy of the example would then pin every stack to one range. The end-to-end harness picks a range that no Docker network of the host holds and passes it for every compose call of its project.

### Scope of this delivery

A signed-in account uploads a Markdown file to `POST /jobs` with an idempotency key, a source language and a target language, a worker translates it unit by unit with the local engine through the memo, every answer passes the acceptance check or the block keeps its source text, and the account downloads Markdown that is byte-identical to the input outside the translated text.

These parts are cut and stay cut. Each was cut for time against the end-to-end path above:

- Upload quarantine, the parser sandbox and the malware scan. A file is read and parsed in the API process under a size cap, a nesting cap and a time cap, and the writer refuses a translation that changes a protected span. A hostile file that gets past those caps is not contained by a separate process.
- Edge limits beyond the current size check. What exists is the upload ceiling of the API (a declared length over it is refused before a byte is read), the plan limits on file size and jobs in flight, and the rate limit on sign-in. Nothing was added in front of the API, such as a proxy with connection, rate or time limits.
- The load test. No run measures behaviour under many concurrent jobs, and every duration of the service is an assumption until one does.
- Continuous integration. The checks are commands that run on a developer machine (`pnpm test`, `node tools/gen/all.mjs --check`, `pnpm check:product`); no pipeline runs them on a push.
- Storybook as a deployed service.
- YouTube links, subtitle files and speech recognition.
- Glossaries beyond the one fixed system glossary: no glossary management and no terminology steps after the engine.
- Chat about a translated document.
- The administrator application and its screens.
- Paid plans and payments.

Also not built, and smaller: source language detection (a request without a source language is refused with `source_language_required`), listing and cancelling jobs, a separate upload route, a committed OpenAPI file with a drift check, and the upload history states `receiving` and `rejected`. Each cut is recorded where it was taken, in the records of the translation stage, the REST API and the one intake function.

## Numbers

The rule for this section: a number is written here only when the command that produced it and its raw output are in the repository. Until the run exists the entry says "not measured yet".

### Cost per document

Not measured. The measurement command reads the cost of each job from the ledger, but no run through the stack has been made, so there is no figure for model calls, tokens or the share of blocks served from the memo, and no figure for a reference document. The command, what it reads and what the one run so far covered are under "Measurement harness" below. Which stage dominates the cost is not known from a run: the engine runs locally and each engine call is written to the ledger, and the model stage, when it is part of a run, is the stage the cost report would show as paid.

### p95 latency

Not measured through the stack. The load test was cut, so there is no p95 of the time from accepted upload to finished job and none for the API routes. The only latency measured is the translation engine alone, called block by block on seven short documents, and it is given under "Measurement harness" below with its sample size. The job deadlines in the section below are computed from assumed base values, not taken from a run.

### Translation quality

One measure was chosen: chrF against a reference translation, on a golden set of seven short documents (English to Ukrainian). Its first value, for the engine alone, is under "Measurement harness" below, with what the measure misses. No value exists yet for the full pipeline through the stack. Besides it there is a per-answer acceptance check (numbers, units, identifiers, URLs, code spans, placeholders, Markdown structure, script and length ratio) and a job-level figure, the share of translatable blocks that failed the check and kept their source text. Neither says whether an accepted translation is good.

### What was measured before any product code

These come from probes run before the build and are the reasons for several decisions above. The probe scripts are under `tools/probes/` and the reports under `docs/research/`. The figures are the ones those probes recorded, taken on a development machine that was not idle; they were not repeated for this delivery.

- A worker killed with SIGKILL: the queue hands the same job to another worker 6 seconds later with the test settings, and the ledger ends with one reservation and one settlement.
- Shutdown with open progress streams: on both HTTP adapters the server does not finish closing and has to be killed at 30 seconds. Completing the streams before shutdown lets a request in flight finish and the process exit in about 4 seconds, in 3 of 3 runs. Forcing connections closed cuts the request in flight, so it is not used.
- Database client defaults: with a pool of 5 and 50 concurrent transactions that each hold 300 ms, 15 to 20 fail on the default wait of 2 seconds. Timeouts and the pool size are therefore set explicitly.
- Test suite of 650 tests, cold: 74.6 s and 9.3 GB with type-checking inside the transformer, 18.4 s and 3.4 GB without it. Type-checking runs as its own step. These timings were taken on a busy machine and carry about 30 percent noise.
- A stale worker is not fenced by the queue library on its own. In two interleavings of a paused worker and its replacement, the guard this project adds passes all 18 assertions; without it 5 fail, all in the interleaving where the replacement has fetched the job and not yet completed it.
- Upload protection: with the framework's stock file interceptor a 500 MiB body is read in full before the refusal, on every HTTP adapter. With this project's checks the server stops reading after at most 26.4 MB, slow headers are closed at 5 seconds and a slow body at 20. A client that sends `Connection: close` sees a broken pipe and no status, so the property is stated as bytes read.
- PDF: translating by page ranges took 176.8 s against 89.2 s for the whole file with nearly identical output.
- The machine translation engine returned a nonsense answer on 8 of 572 lines.

### Answers the brief asks for with numbers

None of the four was measured: how much faster a repeated or restarted job is than a first run, what dominates the cost of a document, what happens at the seams between blocks when a document is larger than a model's context window, and how long adding an input format takes. What the code gives for each: a repeated unit is served from the memo without an engine call; units are at most 150 characters and never overlap, and no model reads a whole document, so a context window does not apply; a new format is one directory under `packages/formats/src/adapters/` with the exported conformance suite, and nothing was timed.

### Measurement harness: one command, one quality number

`node tools/eval/measure.mjs` runs the golden set (`tools/eval/golden/`, seven short original English Markdown documents written for this repository, with a Ukrainian reference for each) and prints one quality measure, the cost per document, and p50 and p95 latency with the sample size. With `--target api` it goes through the stack's public API (register, upload, poll, download) and reads the cost per job from the ledger; with `--target engine` it calls the translation engine alone. It prints which path it measured and, from the ledger, whether the improvement stage ran (`--expect engine` or `--expect improved` fails the command when the observation differs). It never calls the OpenAI API itself. `--out <dir>` saves the raw rows, and `--from <dir>` recomputes every printed number from those rows with no stack.

The quality measure is chrF (character n-grams of order 1 to 6, whitespace removed, beta 2) at corpus level against the reference. It is crude on purpose. It rewards overlap of characters, so it cannot tell a wrong word with the same letters from a right one, punishes a correct paraphrase, and says nothing about meaning, fluency or whether a number was kept (the acceptance check covers numbers). The references were written by an AI executor and not read by a fluent human reader, so the score measures closeness to one plausible translation. Seven documents is a smoke sample. The implementation is our own. It was compared with sacrebleu 2.6.0 (default chrF settings) on the saved rows of the engine run by `tools/eval/sacrebleu-check.py`, whose output is saved in `docs/evidence/quality/engine-alone-20261212/sacrebleu-check.json`: corpus 59.245 there and 59.2 here, each of the seven per-document scores equal to one decimal, copy baseline 8.15 there and 8.1 here (not equal at one decimal); the tests pin two further pairs from sacrebleu. That is one run of one engine's output on seven documents, not a proof for other text. Text is normalised to NFC before counting.

The property the command keeps: no run produces a success exit or a quality number unless every golden document has its own non-empty translation that scores above its own untranslated copy; anything else is reported as a failure that names the document (on stderr, one line per document with the reason). The golden set is the only authority for the source and the reference of a document, so a saved or hand-made row cannot bring its own; a golden document with no row, a row that is not a golden document and a document with two rows are each a failure, and an empty row list or an empty golden set is refused. The per-document verdict is made where a row becomes a sample (`summarize` in `tools/eval/summary.mjs`): a state other than succeeded, an empty output, an output equal to its source (after Unicode normalisation and whitespace), an output that is not a whole translation, and an output whose chrF is not above the chrF of its own untranslated copy are each a failure, so one good document cannot hide a bad one. The corpus score and its copy baseline are printed only when no document failed.

The completeness check exists because a half-translated document still scores far above its own copy (the first half of a reference scores about 55 against a copy baseline of about 8): the output must have the same number of non-blank lines as the reference, at least 75 percent of the reference's length in characters (a design choice; the lowest ratio on the saved real run is 0.89), and no line that is closer to its source line than to its reference line where the reference differs from the source (closeness is chrF, so a source line with a character added still counts as left in English). It sees missing lines, a cut that leaves a short output, and whole lines left in English. It cannot see an output of the right shape and length whose content is wrong, a line translated only in part (the part left in English does not make the line closer to the source than to the reference unless it is the larger part), or a cut under a quarter of the length; the golden documents are line-for-line, so a product output that merges or splits lines is reported as incomplete rather than accepted. chrF against the reference is the only judge of those cases.

Other checks: a job that succeeds with an empty output is a failure; a document that errors out, or whose ledger read fails, is a recorded row (the ledger error is kept on the row) and the rows already measured are kept and saved; the job id is kept when a later request of the same document fails, so its ledger rows are still read; every request, including the engine's and the output download, is cut off at `--timeout-s` of its document (the sleep between polls is cut too) and a document that runs past it is `timed_out`; a job whose creation was never answered has no known id, so its ledger is recorded as unread rather than as empty; the engine's answer must be a non-empty string; ledger output is decoded strictly (eight fields, whole numbers), and a ledger that came from a saved file is checked again where the summary is built (stage names and whole non-negative numbers), so no NaN or `true` counts as an attempt or a cost; the ledger counts as read only when every golden document has a row of its own with a well-formed ledger; problems are printed with their documents before any `--expect` gate can end the run. `--expect` fails (exit 3) when no ledger was read and when the stage's absence is not proven: "did not run" is reported only when the ledger was read for every golden document and holds at least one engine row with attempts above zero for each job; otherwise the stage is "not measured". The ledger query is compared with the one in `packages/ledger/src/reader.ts` by a test; the job status's `low_confidence_count` is summed and printed, so blocks that fell back to the source are visible beside the score. A job with no ledger row at all made no call: its blocks came from the memo, which is shared by all accounts, or the ledger read is not the stack's database. The cost per document is then withheld and the count of such jobs printed, because a rerun on a warm stack would otherwise report a near-zero cost and a near-zero latency as if they were the product's; a reservation with no settlement makes the cost "partly unknown". Cost and latency must be measured on a stack whose memo is empty, which the command cannot verify. Documents run one after another from one account, so the latency holds no queueing; the golden documents are short, so it says nothing about a document that takes minutes.

Exit codes: 0 only when every document is whole and above its own copy; 1 a document failed or is missing, or a ledger read failed; 3 the `--expect` check failed or could not be made; 4 every problem is that an output is not a whole translation.

The cost reader repeats the SQL of the ledger's `readJobLedger` because the command has no Prisma client; it sums the costs the ledger stored and prices nothing. Latency is the client clock from the upload request to the first poll showing a terminal state, so it includes up to one poll interval. p95 on seven documents is the largest value, not a tail estimate.

Cut: the judge score, the numbers-check pass rate column, the weak-pair slice, the before and after columns for the improvement stage in one report (two runs against two stacks give the two columns), and the two other language pairs. Not measured yet: cost per document and latency through the stack, and any run with the improvement stage. The first measurement could only be taken on the engine alone, because the stack could not be built on the machine at that time (free disk space under the 12 GB the build needs).

First measured result, engine alone, no OpenAI call, real translation engine from the image `translate-engine-offline-test` (models baked in, English to Ukrainian), run on a busy laptop (load average about 20), command and raw rows in `docs/evidence/quality/engine-alone-20261212/` and a second run in `docs/evidence/quality/engine-alone-20261212-warm/`:

```
node tools/eval/measure.mjs --target engine --engine-url http://127.0.0.1:<published port> --out docs/evidence/quality/engine-alone-20261212
```

chrF 59.2 on n=7 in both runs (the engine is deterministic). Latency p50 1940 ms and p95 14085 ms in the first run, where the first document took 14085 ms against 1446 to 3290 ms for the others (the cause was not isolated; a cold engine is the likely one), and p50 1653 ms and p95 1854 ms in the second, warm run. These are the engine called block by block by a crude line splitter, not the product: no queue, no protected spans, no memo, no acceptance check. Cost per document: not measured. The two runs were taken before the per-document verdict and the completeness check existed; their saved rows pass both (a test recomputes them with `--from` and expects exit 0), and their `summary.json` files are the output of the older version of the command.

### Deadlines, leases and ceilings

Deadlines, leases and ceilings: every duration of the service is a typed base value in `packages/config/src/slices/deadlines.ts` (46 values, each with a shipped default and an environment variable that refuses a negative number, a zero where a duration or a count is needed, and text that is not a plain decimal number). The derived values (the fenced transaction timeout, the engine and model call, the bridge deadline and improvement budget, the handler deadlines of `unit`, `prepare` and `pdf-run`, the job deadlines) are computed from the base values in `packages/config/src/deadlines/derive.ts`, have no environment variable and no setter, and are never typed a second time.

The fenced transaction timeout is derived from the work inside the transaction: 6 seconds plus 200 rows at 0.02 seconds is 10 seconds. A batch size of 400 gives 14 seconds, and with the 4 second connection wait that is no longer shorter than the 15 second heartbeat, so `assertDeadlines` refuses it; at the shipped allowances the batch sizes that pass every relation are 71 to 249 rows (below 71 a text file of the ceiling needs so many batches that its job passes the maximum deadline; above 249 the timeout plus the wait reaches the heartbeat). The reason for deriving it: a fixed default timeout of 5 seconds with a 2 second connection wait failed 15 to 20 of 50 transactions at a pool size of 5 in a stack probe.

`assertDeadlines` checks fourteen relations and the list of registered item kinds. Each relation was run violated alone, with one base value changed, and each is refused with the names and the values of both sides in the message. Relations that hold for any positive base values (a job deadline is a sum that contains the handler deadlines it needs) are not checked.

Measured on the shipped values: fenced transaction timeout 10, engine call 65, model call 125, bridge deadline 280, improvement budget 140, `unit` handler deadline 3200, `prepare` 130 for 20,000 bytes and 210 for 170,000 bytes, text job deadline 4030 and 7110 for the same files, PDF run deadline 405, 3360 and 6360 for 3, 200 and 400 pages, `pdf-run` handler 465, 3420 and 6420, PDF job 1230, 7140 and 13140. The largest text file whose job deadline fits under 7200 seconds is 174,500 bytes (one byte more gives 7202). The unit handler deadline adds a fixed 60 seconds to its parts; that 60 is a named constant of the rule, not a base value.

The base values are assumptions until a run measures them. The per-page allowance of 15 seconds has the probe's ten seconds a page behind it; the per-row allowance, the bytes per unit and the 2 seconds per unit have no measurement yet, and the 2 seconds per unit can be wrong in either direction.

## Risks that remain

The translation engine is a third-party project pinned by digest. Its model checksums were recorded from the first download, so they show that the files did not change since, not that they are the files the model authors published, and the engine reports no model version, so a changed model file under the same digest would not change the memo key. The engine returned a nonsense answer on 8 of 572 lines in the probe; the check catches such an answer when the source holds numbers, addresses or placeholders, and a plain sentence answered with garbage passes.
- The acceptance check has known holes: a spurious word between kept digits and a word added next to a kept number pass, and a unit symbol outside the list, or a bare `K`, is not checked. The length ratio bounds (0.6 and 1.6) are working values that no quality run has tested.
- A block that fails the check keeps its source text in the downloaded file. The job still succeeds. The status carries the count of such blocks and a low-confidence flag, and the blocks and their reasons are only in a job event, not in the API.
- The Markdown reader is a hand-written subset of CommonMark and has not been run against the CommonMark examples. Exotic nesting of quotes and lists may be classified differently, and the writer is what keeps the output safe: it refuses a translation that changes a code span, a link target or another protected span, and it never offers code, HTML, front matter or definitions for translation.
- A file is read and parsed inside the API process under a size cap, a nesting cap and a time cap. There is no quarantine, no sandbox and no malware scan (cut, see "Scope of this delivery"), and no inspection of the file beyond the type, size and format-reader checks. A parser flaw that the caps do not catch runs in the API process.
- No edge limits sit in front of the API beyond the upload ceiling and the plan limits.
- A process killed between writing the upload and committing the job leaves a file with no row and no owner. Nothing removes it; only temporary files are cleaned at start.
- Files live on one host with no replication, no backup and no measured power-cut behaviour; losing the host loses them.
- A second identical job can reuse a rejected unit answer from the memo before the first job removes it. The second job rejects the block the same way, so the output is not wrong, and it may cost one more engine call.
- Only English, Ukrainian and German are installed in the engine. A request without a source language is refused.
- Every duration is an assumption until a run measures it, and no load run exists, so the behaviour under many concurrent jobs is not known.
- There is no continuous integration: a regression is caught only when someone runs the checks.
- The golden set has seven documents and references written by an AI executor, not read by a fluent human reader, so the quality number is a smoke figure.

## Where the work stopped

The last piece finished is the two-phase intake of a file, the one function behind `POST /jobs`. What exists and is wired from end to end: accounts with sessions, `POST /jobs`, `GET /jobs/:id` and `GET /jobs/:id/output`, the intake, the queue and worker with the prepare, unit and finalize stages, the memo, the ledger, the acceptance check, the Markdown adapter, the local translation engine and its stand-in for tests, the health routes, and a measurement command with a golden set.
- Not built and staying cut: the upload quarantine, the parser sandbox and the malware scan, edge limits beyond the size check, the load test, continuous integration, Storybook as a service, YouTube links and subtitle files, glossaries beyond the fixed one, chat, the administrator application and paid plans. The reason for each is under "Scope of this delivery".
- Not in the API: listing jobs, cancelling a job, a separate upload route and a committed OpenAPI file with a drift check. The interactive API description is served at `/docs`, and it is generated from the running code.
- Not in the intake: source language detection (a request without a source language is refused with `source_language_required`), the upload history states `receiving` and `rejected` (they exist in the table and nothing writes them, and a refused file leaves no row), and steps after the engine (the memo key carries a fixed `no-hint` glossary).
- The status shows the source language and who named it, the unit counts and the low-confidence figures; it does not list the flagged blocks.
- Not measured: the cost per document and the latency through the stack. The measurement command exists and was run against the engine alone only.

## With three more weeks

The cut list, in the order it would be taken up:
1. Run a load test through the stack, and measure the cost per document and the latency, so that the numbers above stop being empty and the deadlines rest on a run.
2. Contain the upload: quarantine, a parser sandbox and a malware scan, and edge limits in front of the API.
3. Detect the source language, so a request may leave it out.
4. List jobs and cancel a job.
5. Write the upload history states (`receiving`, `rejected`) and recover the files a kill leaves behind.
6. Add the separate upload route.
7. Commit the OpenAPI file and add the check that fails when it drifts from the code.
8. Add steps after the engine, such as repair of known engine faults and terminology, and glossary management.
9. Add continuous integration that runs the checks on every push.
10. Add subtitle and video input.
11. Build the administrator application.
12. Add paid plans and payments.
Further work that is not on the cut list, in no priority order:

1. The OAuth flow of the MCP specification next to the personal token.
2. Linking one's own YouTube video through the official API, which removes the dependence on fetching captions from a server address.
3. The glossary as a shared, improving asset: additions straight into a glossary with administrator approval, and personal copies that follow the original.
4. A calibrated quality judge: human labels for a sample of the golden set, so that the score means something in absolute terms.
5. OCR for scanned PDFs and speech recognition for videos without captions.
6. The administrator application in full, after a market study says what to count.
7. Object storage and a second API instance, with the upload path moved off the local volume.
8. Paid plans with the limits they lift.
