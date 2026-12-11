# Decisions

What was chosen, what was cut, and what it costs. This file gives the short version and the numbers.

This file is written ahead of the code. The decisions are made; the behaviour they describe is built ticket by ticket, so a sentence in the present tense about what the service does states the design until the code lands. The decision records under `docs/adr/` and the research under `docs/research/` that this file points to are being moved into the repository. TODO(placeholder): remove this paragraph when both are true.

Sections marked "not measured yet" are filled from real runs before submission. A number that was not measured is never written here as if it were.

## Who this is for

People who publish the same YouTube channel in several languages: one video, one channel per language. Their document is the transcript. They upload a file (or paste a video link, if that part ships; see the order of work below), and get the same document back in the target language, with timestamps kept so the text can go back onto the video.

PDF is supported because the brief requires it and because the same people translate scripts and briefs.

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

The same request to the engine is never sent twice: results are stored under a key built from the text hash, the language pair, the engine and its version. A retried job after a container kill finds its finished blocks there and pays nothing for them.

A store of translated paragraphs that is searched for near matches was rejected. It needs matching rules, invalidation and maintenance that cost more than sending the text again.

### An existing project handles PDF, attached as a submodule

Writing a PDF layout engine is outside what this service is about. An open source project does extraction and writing back, and this repository adds an adapter around it. The cost is a dependency on that project's release rhythm and licence, both recorded in its ADR.

The PDF engine and the translation engine run from images pinned by digest, because building them from source took minutes and did not reproduce. The source of the PDF engine is attached as a submodule at the matching tag, so the code this repository adapts can be read and audited here. The stack does not read the submodules at build or at run time, so a plain clone starts the same way; the clone command with submodules is:

```
git clone --recurse-submodules <repository url>
```

The engine does the layout work itself: it extracts the text, sends each string to a translator endpoint that this service provides, and writes the translated strings back into the page. So for PDF the service's internal document structure is built from the strings that pass through that bridge, not from a parse of its own. That is a knowing deviation from "one internal structure for every format", taken because the alternative is the layout engine this project decided not to write.

### The Agents SDK in JavaScript

The brief names the Python package `openai-agents`. This service is written in TypeScript end to end, and the improvement stage uses the same SDK's JavaScript package, `@openai/agents`, so the agent runs inside the worker and shares its transaction, ledger and budget code. A Python sidecar for one stage would add a second runtime, a second set of tests and a network hop inside the unit of recovery. TODO(placeholder): the SDK version and what, if anything, the JavaScript package lacked.

### Accounts in the first version

The brief does not ask for sign-in. It is here because an upload that is confirmed malicious ends with the file deleted and the sender blocked, and that needs an identity. The MCP server uses the same accounts.

### A personal access token for MCP clients, no OAuth

The MCP specification describes authorization through OAuth 2.1: the server answers 401 with a pointer to its metadata, the client discovers the authorization server, registers itself and runs an authorization code flow with PKCE. This service does not implement that. A user signs in to the web interface, creates a personal access token and puts it into the client's configuration as an `Authorization: Bearer` header on the MCP endpoint.

What the token gives. The server stores only the SHA-256 of the token and shows the plaintext once. Every MCP request passes one guard that looks the token up by hash, compares in constant time and resolves the account; the same guard function serves the web door, so a blocked account is refused on both. A missing, unknown, revoked or expired token and a token of a blocked account get 401 with a `WWW-Authenticate: Bearer` challenge. A request with a foreign `Origin` gets 403. Each tool acts as the token's account and sees only that account's jobs.

Why not OAuth. The service has one kind of client, a developer's own editor or agent acting for the developer's own account, and both clients the brief names accept a static header. OAuth would add an authorization server, client registration, consent and token refresh, and none of it changes what a reviewer can do with the service. The cost of the simpler choice is real: a token in a configuration file is a long-lived secret on the user's disk, it has no scopes narrower than the account, and a client that supports only the OAuth flow cannot connect. Expiry, revocation, a per-token rate limit and "last used" in the token list bound the first of these.

What a probe has shown so far: a guard of this kind was run on NestJS with each of the three HTTP adapters, with the official MCP client. A request with no token, with an unknown token and with a token of a blocked account got 401; a foreign `Origin` got 403; the tool list and a tool call carried the account's identity, and a second account's call carried its own. The client output is the same on all three adapters. Not shown yet, and covered by tests in the tickets that build it: revoked and expired tokens, that one account cannot read another's jobs, and the challenge header (the probe's 401 carried none). TODO(placeholder): a live run from an editor configured from the README alone, with the record of it.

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

### Translation engine and request memoization

Records 0016 (engine) and 0017 (memo) hold the decision, the runs behind it and what was not measured. The engine is LibreTranslate in a separate container; the memo is exact-match and the benefit is measured in the kill-and-restart run (DT-047).

Entry gate, run with the deny list supplied, on the two records, the research report, the probes and the fragments of this ticket (`node tools/adr/entry-gate.mjs docs/adr/0016-translation-engine.md docs/adr/0017-request-memoization.md docs/prompts/DT-015.md docs/sample-paths/DT-015.json docs/research/translation-engines tools/probes/translation-engines tools/probes/memo-duplicates`), exit code 0:

```
entry gate: no findings
```

### The translation engine runs unmodified, baked with its models, behind one adapter

The engine image is pinned by digest in the compose file and in the Dockerfile, and `services/translate-engine/verify.sh` fails when either file uses a tag, when the two digests differ, or when `models.lock` no longer matches the seal recorded in the Dockerfile. The language models (English, Ukrainian, German, both directions between English and each) are downloaded at build time and each file is compared with the checksum in `models.lock`; a mismatch fails the build. The container then starts with no route out: `services/translate-engine/offline-start.sh` starts it on an internal network, waits for health and translates a sentence.

The checksums were recorded from the first download, so they prove that the files did not change since, not that the files are the ones the model authors published.

The adapter has no sidecar, because the engine stays unmodified. `engineVersion` is the image digest, the software version read from `GET /spec` and a fingerprint of the language list read from `GET /languages`. The engine serves no model version, so a changed model file under the same digest and the same language list would not change `engineVersion`; the digest check in `verify.sh` and the sealed `models.lock` are what keep the model files fixed.

The response check has two rules. The recorded garbage answers of the engine are lists of language names written in the target language, which are not the English names the engine serves, so the rule that compares an answer with the served names does not catch them; the rule on shared numbers, addresses and placeholders does. A source without such tokens is never refused by the second rule, so a garbage answer to a plain sentence passes.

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

- Observability stack and deployment pipeline. I already operate an external read-only observability plane and a delivery pipeline with a health-gated blue-green cutover for my other services. Neither is shipped here. This repository exposes what they need (structured logs with a trace id, health endpoints, metrics), and connecting them at production time is configuration.
- Scanned PDFs. A PDF with no text layer is rejected with a specific message. The PDF engine has no OCR, and the one project that visibly translated a scan was dropped to keep one engine and one licence story.
- OAuth for MCP clients. A personal access token is used; see the section above.
- Speech recognition for videos without captions. The service translates captions that exist.
- A hosted fallback translation engine for weak language pairs. The engine runs locally, and a weak pair is reported to the user as weak.
- Linking one's own video through the official YouTube API with the owner's consent. It is the answer to the cloud address problem and is a separate piece of work: an OAuth consent flow and a registered application.
- Chat about a translated document. It is outside the brief; the model stage the brief requires is the improvement of flagged blocks. TODO(placeholder): confirm at submission whether chat shipped.
- Changing glossaries beyond the choice between the system glossary and the account's own: adding a term straight into a shared glossary, changing a value in one's own copy that keeps following the original, and approval of additions by an administrator. Described as backlog tickets.
- Paid plans. Limits belong to the account's plan and the settings screen shows them; the button to get more is present and inert. The page behind it and a monthly subscription are backlog tickets.
- The administrator application beyond its first screen. Accounts and roles, jobs, usage and cost, the system glossary and settings are backlog tickets, and they wait for a market study: without it there is no basis for choosing what the usage screen should count.
- A mobile layout. The interface is built for a desktop width.
- A market study of this product: competitors and why the market would care. A backlog ticket.
- Translation by page ranges for PDF. Measured: nearly the same output at twice the time, and a killed run leaves nothing to resume, so a PDF is one unit of recovery and a repeat is made cheap by the memo of engine requests.

This list is updated before submission with anything else that did not fit, with the reason for each. TODO(placeholder): final pass over this list.

## Numbers

The rule for this section: a number is written here only when the command that produced it and its raw output are in the repository. Until the run exists the entry says "not measured yet".

### Cost per document

Not measured yet. TODO(placeholder): model cost per document from the ledger for the three reference documents (a Markdown transcript, a short PDF, a long PDF), with the number of model calls, the tokens, the share of blocks served from the memo, and the command that prints it.

### p95 latency

Not measured yet. TODO(placeholder): p95 of the time from accepted upload to finished job per document type, and p95 of the API routes under an open load model, with the load profile, the machine and the command.

### Translation quality

Not measured yet. TODO(placeholder): the one chosen metric with its number, the dataset size, and what the metric cannot tell.

### What was measured before any product code

These come from probes run before the build and are the reasons for several decisions above. TODO(placeholder): the probe scripts and raw outputs are being moved under `docs/research/`; each line below then gets the path of its run. The research reports were fact-checked by a second model. Most of the lines below come from later probe runs that a second model has not checked. The numbers were traced back to the raw outputs by a separate review, except for the three lines on shutdown, database client defaults and the test suite, which come from the latest probe and have not had that review yet.

- A worker killed with SIGKILL: the queue hands the same job to another worker 6 seconds later with the test settings, and the ledger ends with one reservation and one settlement.
- Shutdown with open progress streams: on both HTTP adapters the server does not finish closing and has to be killed at 30 seconds. Completing the streams before shutdown lets a request in flight finish and the process exit in about 4 seconds, in 3 of 3 runs. Forcing connections closed cuts the request in flight, so it is not used.
- Database client defaults: with a pool of 5 and 50 concurrent transactions that each hold 300 ms, 15 to 20 fail on the default wait of 2 seconds. Timeouts and the pool size are therefore set explicitly.
- Test suite of 650 tests, cold: 74.6 s and 9.3 GB with type-checking inside the transformer, 18.4 s and 3.4 GB without it. Type-checking runs as its own step. These timings were taken on a busy machine and carry about 30 percent noise.
- A stale worker is not fenced by the queue library on its own. In two interleavings of a paused worker and its replacement, the guard this project adds passes all 18 assertions; without it 5 fail, all in the interleaving where the replacement has fetched the job and not yet completed it.
- Upload protection: with the framework's stock file interceptor a 500 MiB body is read in full before the refusal, on every HTTP adapter. With this project's checks the server stops reading after at most 26.4 MB, slow headers are closed at 5 seconds and a slow body at 20. A client that sends `Connection: close` sees a broken pipe and no status, so the property is stated as bytes read.
- PDF: translating by page ranges took 176.8 s against 89.2 s for the whole file with nearly identical output.
- The machine translation engine returned a nonsense answer on 8 of 572 lines.

### Answers the brief asks for with numbers

TODO(placeholder), each from a recorded run: how much faster a repeated or restarted job is than a first run; what dominates the cost of a document; what happens at the seams between blocks when a document is larger than a model's context window; how long adding a new input format takes and which files it touches.

### Deadlines, leases and ceilings

Deadlines, leases and ceilings: every duration of the service is a typed base value in `packages/config/src/slices/deadlines.ts` (46 values, each with a shipped default and an environment variable that refuses a negative number, a zero where a duration or a count is needed, and text that is not a plain decimal number). The derived values (the fenced transaction timeout, the engine and model call, the bridge deadline and improvement budget, the handler deadlines of `unit`, `prepare` and `pdf-run`, the job deadlines) are computed from the base values in `packages/config/src/deadlines/derive.ts`, have no environment variable and no setter, and are never typed a second time.

The fenced transaction timeout is derived from the work inside the transaction: 6 seconds plus 200 rows at 0.02 seconds is 10 seconds. A batch size of 400 gives 14 seconds, and with the 4 second connection wait that is no longer shorter than the 15 second heartbeat, so `assertDeadlines` refuses it; at the shipped allowances the batch sizes that pass every relation are 71 to 249 rows (below 71 a text file of the ceiling needs so many batches that its job passes the maximum deadline; above 249 the timeout plus the wait reaches the heartbeat). The reason for deriving it: a fixed default timeout of 5 seconds with a 2 second connection wait failed 15 to 20 of 50 transactions at a pool size of 5 in a stack probe.

`assertDeadlines` checks fourteen relations and the list of registered item kinds. Each relation was run violated alone, with one base value changed, and each is refused with the names and the values of both sides in the message. Relations that hold for any positive base values (a job deadline is a sum that contains the handler deadlines it needs) are not checked.

Measured on the shipped values: fenced transaction timeout 10, engine call 65, model call 125, bridge deadline 280, improvement budget 140, `unit` handler deadline 3200, `prepare` 130 for 20,000 bytes and 210 for 170,000 bytes, text job deadline 4030 and 7110 for the same files, PDF run deadline 405, 3360 and 6360 for 3, 200 and 400 pages, `pdf-run` handler 465, 3420 and 6420, PDF job 1230, 7140 and 13140. The largest text file whose job deadline fits under 7200 seconds is 174,500 bytes (one byte more gives 7202). The unit handler deadline adds a fixed 60 seconds to its parts; that 60 is a named constant of the rule, not a base value.

The base values are assumptions until a run measures them. The per-page allowance of 15 seconds has the probe's ten seconds a page behind it; the per-row allowance, the bytes per unit and the 2 seconds per unit have no measurement yet, and the 2 seconds per unit can be wrong in either direction.

## Risks that remain

TODO(placeholder): written at submission from what the kill tests, the file attacks and the load run showed. Known today: the translation engine and the PDF engine are third-party projects pinned by digest, and a PDF job repeats its layout work after a kill.

## Where the work stopped

TODO(placeholder): written at submission: the last ticket finished, the tickets left open and the state each was left in.

## With three more weeks

TODO(placeholder): rewrite before submission from what was actually left out. The list as it stands:

1. The OAuth flow of the MCP specification next to the personal token.
2. Linking one's own YouTube video through the official API, which removes the dependence on fetching captions from a server address.
3. The glossary as a shared, improving asset: additions straight into a glossary with administrator approval, and personal copies that follow the original.
4. A calibrated quality judge: human labels for a sample of the golden set, so that the score means something in absolute terms.
5. OCR for scanned PDFs and speech recognition for videos without captions.
6. The administrator application in full, after a market study says what to count.
7. Object storage and a second API instance, with the upload path moved off the local volume.
8. Paid plans with the limits they lift.
