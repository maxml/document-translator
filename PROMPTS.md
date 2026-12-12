# How AI was used to build this

This file is a log, kept from the first day of the project. It records what I delegated to AI, what I decided myself, and where one of us overruled the other. It is updated as the work goes on, so later entries may reverse earlier ones.

## Setup

I work with Claude Code as a conductor in the terminal. The conductor reads, plans and briefs; it does not get the last word on product decisions. Bulk work goes to subagents with a written brief and a narrow scope. Anything a subagent reports is treated as a claim until it has been attacked. The research reports were fact-checked by a model from a different family and each finding was ruled on separately. The later probe reports (HTTP adapters, PDF, data access) have not had that second model; their numbers were traced to the raw outputs by a separate hostile review of this repository's documents, which is how several statements here came to be corrected.

Models and what each does:

| Role | Model | Why this one |
| --- | --- | --- |
| Conductor: briefs, rulings on review findings, final wording | Claude Fable 5.2 | Holds the whole project in context |
| Research authors and executors | Claude Sonnet 5.5 | Collects sources and runs probes; cheap enough to run six in parallel |
| Independent fact-check and hostile review | GPT-6.1 (a different model family) | A reviewer from the author's own family tends to agree with it |
| Judge for the golden dataset (planned, not run: the quality number reported is chrF, which uses no judge) | Claude Opus | Different family from the OpenAI model whose output it scores |
| Final compliance audit (planned for submission; not done at the time of this entry) | Claude Opus, fresh context | Has seen none of the build sessions |

## What I delegated

- Reading the brief and my own earlier projects for parts worth reusing, then mapping them.
- Six research packages run in parallel, each with a brief written before any search: translation engine, PDF translation project, YouTube transcript source, untrusted uploads with attack and load testing, technology choices, Stark branding. Search engines with model answers were used for leads only. A claim counts as verified only if the author opened the primary source or ran the thing; anything else stays in the report marked as unverified.
- Drafting the backlog tickets and the ADRs.

### PDF engine probes and record 0023

Delegated: the five probe scripts and their shared library, the logging translator command, the generator of the synthetic fixtures, the report helpers with their tests, and the first drafts of record 0023 and of the research report, each from a brief that listed the exact numbers and the format rules of the record checker.

Written by hand: the choice to drive the engine as an unmodified container through its command translator, the rule that a PDF is one unit of recovery, and the wording of what the runs do not show: the call to the telemetry host, scanned input, other language pairs, and the comparison of candidates on the same files.

Constrained in the briefs: every number in the record is quoted from the committed output of one run and cited to its lines in the results table, and a checker compares them; a merged page-range output is not called the same translation as the whole run, because the committed run covers one fixture only; the licence section is worded as a belief about aggregation and as not legal advice; the engine's timeout is described as the engine's own setting, read from the running engine, not as the one-second tick the probe observed, which is a lower bound.

### Translation engine and memo records

Delegated: the comparison runs of three self-hosted engines, the duplicate-block counter, and the first drafts of ADR 0016 and ADR 0017, each from a brief that listed the facts and the checker's format rules. Written by hand: the decision itself (a deterministic engine for the draft, a model only for the improvement) and the wording of what the runs do not show.

Constrained in the briefs: the determinism claim is limited to the same image digest, model files and input on one machine, because the second call to the server often returned in about 3 ms, which points to a cache; the runs were repeated in fresh containers.

Constrained in the briefs: the duplicate-block count is not called the benefit of the memo. It counts repeats inside one document, and the benefit is left to the kill-and-restart run.

### Translation units

Delegated: the units package (splitter, unit constructor, placeholder handling, joiner, error catalogue), the config slice with the hard maximum and the specs to one executor from the ticket text and the unit size record.

Carried over from earlier work: nothing. The code was written for this repository from the ticket.

Constrained in the briefs: the hard maximum comes from the recorded run and is configuration, defined once; the constructor of a unit is the place that refuses an oversized one; protected spans stay out of the engine text and come back exactly; splitting and joining reproduce the source text exactly when nothing is translated.

### Internal document structure

Delegated: the whole package (types, constructor and validation, block ids, translations, serialisation, row mapping, error catalogue, specs, the reader test and the migration) to one executor from the ticket text.

Carried over from earlier work: nothing. The code was written for this repository from the ticket; no file of the author's earlier work was copied.

Constrained in the briefs: the structure must carry a Markdown document with headings, paragraphs, lists, code blocks, links and inline code without loss, because the Markdown adapter, the translation units and the accepted-translation check build on it. A spec reads a Markdown fixture into a document, stores it, and writes it back byte for byte.

### Engine container and adapter

Delegated: the adapter modules (transport with timeout, retry and abort, response check, health cache, fake engine), the Dockerfile with the model installer, the verification and offline-start scripts and the compose fragment, each from a brief that listed the behaviour, the exact signatures of the neighbouring modules and the words the package may not contain. Written by hand: the recorded model checksums, the contract fragment and this record.

The briefs carried the rules of the response check as two separate rules, because a first reading of the ticket assumed the garbage answer could be recognised from the language names alone, and the recording of the real engine showed it cannot.

### Memoized engine requests

Delegated: the key module, the error codes with their catalogue and the claim statements, the memo factory with its three functions, the migration with the Prisma models, the cleanup command and the package manifest, each from a brief that listed the behaviour, the exact signatures of the neighbouring modules and the statements the code had to run. Written by hand: the package index, the lockfile entry produced by the package manager, the regenerated technology table and this record.

The briefs fixed the points the ticket left open: the order of the key fields, what a whitespace-only text answers, that the boundary whitespace is kept in the claim row, and that the fence check goes through the ledger's public function.

### Accepted translation check

Delegated: the whole package (token extraction, the number convention table, the length-ratio guard, the error catalogue, the single constructor and the attach helper, the specs and fixtures), the config slice with its variables and the decision text, to one executor from the ticket text and the research record of the unit-size sweep.

Carried over from earlier work: nothing. The code was written for this repository from the ticket.

Constrained in the briefs: a rejected answer is never stored as a translation; the check is deterministic and uses no model; fixtures are engine-like outputs written by hand from the research records, including the loss of a digit; and each check has a mutation that turns its test red.

### Measurement harness and the golden set

Delegated: the single measurement command (`tools/eval/measure.mjs`), the chrF implementation, the summary and its specs, and a first set of seven short English documents with Ukrainian reference translations, to one executor from the tickets DT-060 and DT-064 and a brief that said a number never gets written unless a command produced it.

Constrained in the brief: the command prints which path it measured (through the public API, or the engine alone) and whether the improvement stage ran, read from the ledger; cost and anything else it cannot read is printed as not measured; failed documents are counted as failures and left out of quality and latency; a saved run can be recomputed from its raw rows with no stack.

What the run does not establish: the Ukrainian references were written by the AI executor and have not been read by a fluent human reader, and seven documents is a sample size for a smoke number, not for a claim. The first run of the harness measured the engine alone, because no stack could be built on the machine at that time (disk space); the number says so in its own output.

### Engine stand-in container

Delegated: the stand-in server, its Dockerfile, the compose override, the contract run, the stack script and the specs, from one brief that listed the routes the adapter calls, the behaviour of the stub engine to copy, the scripted failures and the rule that the stand-in publishes no port. Written by hand: this record.

The brief fixed the points the ticket left open: the request log is kept on a volume, the real engine is switched off by a compose profile and the stand-in takes its network name, and the adapter contract test runs unchanged with only the module that starts the engine replaced.

## What I decided myself

- Who the product is for: people who run the same YouTube channel in several languages.
- The translation itself is done by a deterministic machine translation engine. The LLM improves that draft and answers in chat, which are the places a deterministic tool cannot cover.
- No paragraph store for past translations. Requests to the engine are memoized instead.
- PDF handling comes from an existing open source project attached as a git submodule. I do not write a PDF layout engine.
- Submodules stay. The README gives the clone command.
- Accounts and authorization are in the first version, for the web app and for the MCP server.
- The second input format is Markdown.

## What I wrote myself

Almost all code in this repository was drafted by AI executors from written briefs, and I read it against the tickets, the checkers and the raw outputs before it went in. The parts below are the ones I wrote or decided by hand, as the entries under "What I delegated" record them. Nothing here claims a line count: this file has no measurement of how much of the code is mine, and none was made.

- The decision to run the PDF engine as an unmodified container through its command translator, the rule that a PDF is one unit of recovery, and the wording of what the PDF runs do not show (the telemetry host call, scanned input, other language pairs, no comparison of candidates on the same files).
- The decision that a deterministic engine drafts and a model only improves, and the wording of what the engine comparison runs do not show.
- The recorded model checksums of the translation engine, the contract fragment of its adapter, and the package index and lockfile entry of the memo package (the lockfile entry was produced by the package manager).
- Who the product is for, the order of work, and the scope rulings listed under "What I decided myself".
- The rulings on review findings. Corrections I made to AI output are in "Where I overruled the AI" (items 1 to 18) and in the entries for the record drafts under "Where the AI overruled itself or was corrected by evidence"; the checker, the raw output or a hostile reviewer is named in each.

## Where I overruled the AI

1. Translation by LLM. The AI read the brief literally ("Translates the content using an LLM") and proposed sending every chunk to a chat model through a free OpenAI-compatible provider. I rejected it. Machine translation was a solved, cheap, repeatable problem before LLMs, and a model that rewrites a 200-page document is slow, expensive and different on every run. The LLM is kept for the part where it adds something: fixing terminology, context and tone in the draft.
2. Translation memory. The AI proposed storing translated paragraphs so the same paragraph never costs twice. I rejected the store: maintaining it would cost more than sending the text again. A memoize table keyed by the request does the useful part of that job.
3. Submodules. The AI wanted them limited to documentation tooling, because a reviewer may clone without `--recurse-submodules`. I kept one for the PDF engine as well. In the end the stack runs the engines from images pinned by digest and does not read a submodule at build or run time, so a clone without it works too; the submodule pins the source of the PDF engine. Reusing a maintained project beats rewriting it, and the clone command is one line in the README.
4. PDF experiments. The AI planned to compare three ways of rewriting a PDF by its own experiments. I replaced that with a search for an existing project that already does it.
5. Scope. The AI proposed cutting chat, object storage and several other items before any research was done. I postponed the cut until the research packages show what each item costs.
6. Accounts. The AI suggested skipping sign-in because the brief does not ask for it. I kept it: blocking a sender of a malicious file needs an identity.

7. Stack choices from the research package. The research author recommended a Vite single-page app, plain pnpm workspaces and a hand-written queue table. I chose Next.js for its larger support base, Nx because my starter already uses it and that gets the skeleton up faster, and the pg-boss library for the queue: it uses the same locking idea and leaves less code of ours to maintain.
8. New official NestJS packages. The AI advised against the official MCP, storage and idempotency packages because they were six days old. I took them: they come from the framework's own maintainers, and a first-party package is a better bet than our own glue for the same job.

9. Replacing parts of my starter. After three narrow probes the AI recommended swapping the starter's HTTP adapter, ORM and test runner for alternatives. The probes had asked a handful of questions each (upload limits and hostile filenames; sharing a transaction with the queue; three tests) and found small differences. I asked why we were leaving parts that already work and are already wired, and there was no answer that survived the question. The starter's Fastify adapter, Prisma and Jest stay; the queue library is this project's own addition.
10. "The options are almost the same." When I pushed back on point 9 the AI swung the other way and wrote that the alternatives had almost no advantages. That was the same mistake in reverse: a conclusion wider than what was measured. These technologies differ a great deal; the probes had only shown that they did not differ on the few questions asked. Each ADR now states three things separately: what was asked and what came out, what was not measured and where the options are known to differ, and the decision. Deeper probes were started on the questions where the options really differ.
11. Dependencies left below the latest version. The agent that upgraded the starter moved the framework and its direct peers and left the ORM, the package manager, the CSS framework and others where they were, with the note that nothing forced the upgrade. The AI accepted that report. I did not: the instruction was the latest version of everything, and the only acceptable reason to stay behind is a peer range that makes the install or the build fail, shown with the failing output. TypeScript is the one such case so far.
12. Glossaries by topic, and "None". The prototype offered a list of topical glossaries and an option to translate with none. I removed both. Topical glossaries multiply without end, and a translation should always run with somebody's glossary: the system one by default or the account's own.
13. Limits printed on the upload form. The prototype showed the size, page and concurrency limits next to the upload button. They are not something to put in front of a user. They belong to the account's plan and are visible in settings; a user meets a limit in the specific error when they hit it.
14. An administrator view with no roles and no service of its own. The AI drew an administrator page as a tab of the user application, with a heading that promised service health and a screen that showed none. The administrator application is a separate service with its own sign-in by role, and its one screen in this version shows service health.
15. Small things on the screens that I had to point out: a history list without pagination, and the language fields in the wrong order (the target language, the one that matters, belongs on the right).
16. A prototype with no route into Storybook. The AI built a complete static prototype of the screens, and no ticket put those screens and states into Storybook, which lived inside the web application with three stories. Interface elements now live in one package that owns Storybook, Storybook runs as its own service, and the web and administrator applications take every element from that package. The prototype stays outside the application as a reference.
17. The improvement stage could not be seen. The result screen showed a count of blocks the model had improved and nothing else. The stage the brief cares most about was invisible. The result now lists each improved block with the engine's translation, the improved one and the reason the block was flagged, and the job screen shows the stage with its own progress.
18. Research kept outside the repository. After a full day the research reports, the probes and the review rounds were still in a working folder, to be moved "by tickets later". They are the main evidence for how this was built and they go into the repository first.

## Where the AI overruled itself or was corrected by evidence

1. Reusing my earlier LLM layer. One of my projects already has a provider layer with budgets and retries. The AI recommended against lifting it, because it drives a command line client as a subprocess, and this brief asks for the OpenAI Agents SDK. That was right and I agreed.
2. Copying my earlier ADRs. My starter repository has ADRs for the stack. The AI checked them and found that the ones for the backend framework, the ORM, the database and the frontend describe the chosen option without arguing against the alternatives. They are being rewritten here from fresh research.
3. Chunk overlap. Chunking advice for retrieval says to overlap chunks. The AI dropped it for translation after working through what it would do: overlapping text would be translated twice and appear twice in the output. A neighbouring chunk is passed as read-only context.

4. The backlog did not survive its first hostile review. A reviewer from a fresh context, briefed to break the plan, returned 34 findings on the first version of the tickets, five of them blockers, among them: a unit killed in the middle of an engine call could never finish; the ledger's call id was derived from content, so a retry or a repeated paragraph was refused; the guard against a worker that wakes up after its job was taken was missing from the acceptance criteria; and the Agents SDK requirement was in no acceptance line at all. The second round found 20, about a third of them defects that the fixes had moved rather than removed (the guard covered only the last write of a handler, not the ones in between). The third found 14, one blocker: the default timeouts could not pass their own start-up check. The question that worked in the later rounds was "what did this fix move?", not "is it fixed?".
5. The MCP endpoint had been probed on the wrong adapter. The first probe ran on the framework's plain Node adapter. When the adapter decision came back to Fastify, the hard requirement of the brief was unverified on the adapter the product uses. The same server and client were then run on all three adapters and the client output is byte-identical.
6. TypeScript 7. The research and the tickets named the newest TypeScript. The upgrade of the starter showed by experiment that version 7 ships no programmatic compiler API and that the linter and the workspace tooling refuse it by their peer ranges. The project is on TypeScript 6.

7. The documents themselves. The README, this file and DECISIONS.md were written ahead of the code and then given to a hostile reviewer with the raw probe outputs. It found 23 problems. The ones worth remembering: "18 of 18 interleavings" was 18 assertions over two interleavings; the YouTube refusals were reported without the retry that succeeded; the first acceptance criterion promised that every name and date is checked when the planned check covers numbers, units, links and identifiers; and the README's status note said only untrue sections carried a marker while whole sections of design were written in the present tense with none.
8. "The options are about the same." After I refused to replace the adapter, the data layer and the test runner on thin evidence, the AI swung the other way and reported that the alternatives barely differ. I did not believe that either and asked for deeper probes. They found real differences the narrow ones had missed: a server with open progress streams hangs on shutdown on both HTTP adapters until the streams are completed first; Prisma's default transaction timeouts fail 15 to 20 of 50 concurrent transactions on a pool of 5, and its rename flow drops the column; the slow part of the test suite was the type-checking transformer, not the runner (74.6 s against 18.4 s for 650 tests). An earlier figure for image sizes did not match the built images. The choices stayed, each with a mitigation that is now an acceptance line with a test.

### The first stale-worker run no longer counted

The first run of a worker paused past its expiry reported 18 passing assertions with a guard around completion. I voided it as evidence for three reasons and had the probe rebuilt: its ledger was keyed on unit and event, while the ledger of this project keys on the call, the attempt number and the event, so a stale worker writes under its own attempt and no unique key refuses it; it guarded the completing write only, while a handler also writes before it completes; and it tested the guard as one piece. The rebuilt probe fences every write of the handler and removes the lock, the check and the affected-row count in combinations. Four of the five combinations went red and the count alone stayed green, which I record as a second fence and not as a part pinned by its own mutation.

### The probe judged an end state that does not hold

The first live run of the rebuilt probe was red with the fence on. The assertion that the item ends completed was wrong: after the stale worker's write the queue can return the item to retry, because the worker outlived its expiry. The assertion was replaced by one that counts settled rows, and the end state is printed as a fact.

### The record drafts

The two records were drafted by AI coders from briefs that quoted the committed output rows and the checker's rules, and each draft was read against the output. The corrections I made were mechanical and each came from the checker or from a quoted row: a required heading renamed so the checker finds it, output rows that had lost their key or gained a prefix inside the quote marks, and the name of the option put back on lines that listed a difference without it. A draft that rejected the event store only because it was not run was rewritten to give the difference that rejects it.

### The probe script and the record drafts

The probe script and record 0010 were drafted by AI coders from written briefs. The brief for the script fixed the printed lines, the kill by signal on a recorded container id and the bounded polling; the brief for the record quoted the committed output rows and the checker's rules. Each draft was read against the live run and against the checker before it was committed.

The run was done live before any number was written into the record: the sizes at the kill (138412032 and 145752064 bytes) differ from run to run, so the record quotes only the rows of the committed run, and the checker compares every number in the results table with that output.

## Failures worth recording

- The first version of the backlog carried a file that belonged to private tooling and had no business in a public repository. It was removed and the commit rewritten while the repository was still private.
- The research subagents were briefed to write their own report files. The tool refused them that one file, so the conductor writes each report from the text the subagent returns. The reports say so.
- An API key was put into `.env` at a moment when the repository had no `.gitignore`. The file had not been committed and is in no branch's history; the ignore file was added and pushed before anything else. A repository gets its ignore rules in the first commit, not when the first secret arrives.
- A translation engine that answers with nonsense. On 8 of 572 lines in the PDF probe the machine translation engine returned a list of language names instead of a translation, on short lines made of a name or an affiliation and an e-mail address. Nothing in the pipeline would have noticed. Every engine answer is now checked by code, and a failed check keeps the source text and flags the block.
- A usage limit stopped every agent for three and a half hours in the middle of the first day. The working journal is now updated before each agent starts and after each report, so that a stopped session can be picked up by another.
- The first branding pass proposed the company's own typefaces. They are served from the company site with no open licence, so they cannot be committed to a public repository.
