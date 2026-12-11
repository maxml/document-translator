# Document Translator

A service that takes a document in one language and gives the same document back in another: a PDF comes back as a PDF, a Markdown file as Markdown, a subtitle file as subtitles with its timings.

It is an assessment project for Stark Future and is not affiliated with Stark Future.

> Status: nothing below is implemented yet. This README describes the design and is rewritten as each part lands. Every section that is not yet true starts with the marker `TODO(placeholder)`, and no marker is left at submission. What exists in this repository today: the stack skeleton that starts with one command (web, API, worker and administrator application, with PostgreSQL), the assessment brief, the backlog under `docs/backlog/` and the decision log in `DECISIONS.md`. The research and the probes behind the decisions are being moved in.

## Who this is for

People who publish the same YouTube channel in several languages: one video, one channel per language. Their document is the transcript. They give a file (or, if that part ships, a video link), choose a language, and get the same document back with timestamps kept, so the text can go back onto the video. PDF is supported because the brief requires it and because the same people translate scripts and briefs.

## Start it

```
git clone --recurse-submodules <repository url>
cd document-translator
cp .env.example .env        # put your OpenAI API key into OPENAI_API_KEY
docker compose up --build
```

A clone without `--recurse-submodules` starts the same way: no build reads a submodule directory, and the submodule holds the source of the PDF engine for audit and licence. The start also works without the copy of `.env.example`, because every service loads `.env.example` first and `.env` after it when present. The copy is where the OpenAI key goes. With the key empty the stack starts, and the readiness endpoint of the API reports the provider key as degraded.

Once the stack is healthy, the web application answers on http://localhost:3000, the API on http://localhost:4000 (liveness at `/healthz/live`, readiness at `/healthz/ready`) and the administrator application on http://localhost:3100. Each port is a variable in `.env.example`; change one line when a port is busy. Several copies of the stack can run side by side: give each its own project name with `docker compose -p <name> up --build` and its own ports.

Footprint: peak memory 277 MB, disk 1708 MB, first build 899 s, measured on 12 cores, 31 GB, Intel(R) Core(TM) i7-8750H CPU @ 2.20GHz.

The three numbers come from `tools/footprint/measure.sh`, which removes this project's containers, volumes and images, builds without the cache, starts the stack and records the result under `docs/evidence/footprint/`. `tools/footprint/measure.sh --check-readme` compares this line with the latest record.

TODO(placeholder): how to create the first account.

## What it does

TODO(placeholder): design, not built yet.

1. An upload is received with hard limits on size and time, stored in quarantine, and inspected in a sandbox with no network before anything reads it. A corrupt file, an encrypted or scanned PDF, a file over the limits and an unsupported type each get their own message and a next step.
2. A Markdown or subtitle file is read into one internal structure of blocks. A PDF goes to a PDF engine that extracts the text and does the layout itself, and sends each string to a translator endpoint of this service; the blocks of a PDF job are those strings. The source language is the one the user named; it is detected only when the field was left empty.
3. A machine translation engine, running locally, translates block by block. Requests to it are memoized, so the same text is never sent twice.
4. Code checks every answer: numbers, units, links, code spans, identifiers, placeholders, the consistency of terms across the document, and the shape of the answer. A block that fails a check is flagged.
5. A language model improves only the flagged blocks. This is the stage built on the OpenAI Agents SDK.
6. The document is written back in the structure it came in, and the user sees what was improved, what was kept as source text, and why.

Progress is streamed to the browser while the job runs. The job runs on the server; the page can be closed.

Still to be added: one screenshot of the job screen and one of the result screen.

## Architecture

TODO(placeholder): design, not built yet.

Two front doors onto one core. The web application talks to the REST API; an editor or agent talks to the MCP server. Both call the same intake package, so a document submitted through either door gets the same limits, the same checks, the same job and the same errors. Neither door reaches the database or the queue on its own.

The stack: TypeScript on Node; NestJS on the Fastify adapter for the API and the worker; Next.js for the web application and for a separate administrator application; PostgreSQL with Prisma; pg-boss for the job queue, in the same database; Jest; an Nx workspace. Interface elements live in one package with Storybook running as its own service. The translation engine, the PDF engine and a parser sandbox are long-lived services on internal networks with no route out. No application container mounts the Docker socket.

What makes it survive a restart:

- The queue lives in PostgreSQL and a job is enqueued in the same transaction as the row that describes it, so there is no job without its row and no row without its job.
- Every call to the engine or to the model is recorded in an append-only ledger as a reservation before the call and a settlement after it. The role the application uses can insert into and read that table and nothing else.
- Every durable write of a handler goes through one function that first checks the handler still holds its queue item at the attempt it fetched. A worker that wakes up after its job was taken cannot write.
- A killed job continues from what the ledger and the memo already hold. A PDF is one unit of recovery: it starts again, and the memo makes the repeat cheap.

Still to be added: the component diagram, the sequence of one job, and the map of the repository, generated from the code. The reasoning for each technology goes into decision records under `docs/adr/`, each with a probe that can be rerun, and the research behind them under `docs/research/`.

## Why an agent, and why there

TODO(placeholder): design, not built yet; the tools the agent has, its turn and time budgets, and the measured share of blocks that reach it are added from the running system.

The translation itself is not done by a language model. Machine translation is cheap, fast and the same on every run; a model that rewrites a two-hundred-page document is none of those.

The agent sits at the one stage where a plain completion is not enough: improving a block that a check has flagged. To repair it the model has to look things up and verify its own work: the glossary term that applies, how the same term was translated elsewhere in this document, whether the numbers of the source survived, and it has to decide when to stop and keep the source text. Those are tool calls in a loop with a budget, which is what the Agents SDK gives, with the model reached through one gateway so that tests never call the real API.

It is not used for the translation, for splitting the document, or for the checks themselves: each of those has a deterministic answer.

## Use it from an editor through MCP

TODO(placeholder): everything in this section is the intended recipe. It is replaced by the exact text that a script runs against the stack, so that the documentation cannot drift from what works. One design question is still open and decides step 2: how a file travels from the editor's machine to the server, which runs in a container and cannot read the client's disk.

The MCP server exposes three tools: start a translation from a file or a link, read the status or the result of a job, and list recent jobs. A client authenticates with a personal access token of an account; the reasons for a token and not OAuth are in `DECISIONS.md`.

Step 0, get a token without opening the web interface. The command asks for the password; it is not passed as an argument:

```
tools/token.sh you@example.com
```

Step 1, add the server to the client. Claude Code:

```
claude mcp add --transport http document-translator http://localhost:<port>/mcp --header "Authorization: Bearer <token>"
```

Cursor, in `.cursor/mcp.json`, with the token taken from the environment so that it is not written into a file:

```
{ "mcpServers": { "document-translator": { "url": "http://localhost:<port>/mcp", "headers": { "Authorization": "Bearer ${env:DOCUMENT_TRANSLATOR_TOKEN}" } } } }
```

Verify in three steps:

1. Ask the client to list its tools. The three tools of this server are there.
2. Ask it to translate the sample transcript into Ukrainian. It answers with a job id at once.
3. Ask it for the result of that job. It returns the translated document, or a link to it when the document is large.

## Testing guide

TODO(placeholder): the suites and their commands are filled in as they land. The layers:

- Unit and integration tests per package. They never call the real OpenAI API: the model is behind an interface with a recorded fake, and the translation and PDF engines have stand-in containers.
- Kill tests: a script kills the worker, the API or the whole stack at chosen moments of a job and asserts that the job finishes or fails with a specific code within its deadline, that nothing was paid for twice, and that nothing of the dead run is left behind.
- File attacks: corrupt, oversized, wrong type, hostile filenames, a decompression bomb, through both doors, with the same verdict on each.
- The MCP recipe above, run by script against a clean stack.
- A load run with an open model, which is where a stall shows.
- The quality metric on the golden set. It is run on demand and never in CI, because it costs money.

What the reviewers' own steps should show:

| Step | What happens |
| --- | --- |
| Upload a PDF | The job screen shows each stage; the result offers the translated PDF and lists flagged and improved blocks |
| Translate through MCP alone | The recipe above, without the web interface |
| Restart the stack in the middle of a job | The job is picked up again after the restart and the screen reconnects by itself; a Markdown job continues from its finished blocks, a PDF job starts its run again with finished strings served from the memo |
| A corrupt file, a huge file, an unsupported type | Each is refused with its own message and a next step; the server stops reading a huge file long before its end |

## Acceptance criteria this project sets for itself

TODO(placeholder): the command and the result for each.

1. Facts survive. In every block, the numbers, units, links, code spans and identifiers of the source are in the translation (numbers compared after locale formatting), checked by code; a block that fails keeps its source text and is listed as kept.
2. A restart costs nothing twice. After a kill at any moment, each job finishes, or fails with a specific code, within its deadline, and the ledger shows no settled call paid for twice.
3. Timings survive. A subtitle file comes back with the same number of cues and the same times.

## Translation quality

TODO(placeholder): the metric is not chosen or measured yet. One metric will be measured and reported in `DECISIONS.md`. The judge is a model from a different family than the one that improves the text and is not calibrated against human labels, so the number compares two versions of this pipeline and is not an absolute grade.

## When it breaks at 3am

TODO(placeholder): where to look first: the health endpoints, the structured logs with a trace id per job, the metrics, the service health screen of the administrator application, the list of dead jobs with their reason codes, and the runbook under `docs/`.

## Limitations, stated up front

These follow from decisions already made and from measurements; the ones about behaviour hold once the code exists.

- A YouTube link may fail when the service runs on a cloud machine: YouTube refuses many server addresses. Uploading the subtitle file always works. TODO(placeholder): whether the link path is in this version at all; see `DECISIONS.md`.
- YouTube's own auto-translated captions are not used. In the research one tool was refused with HTTP 429 three times out of three, and another was refused once and succeeded on a retry.
- A scanned PDF with no text layer is rejected. There is no OCR.
- A PDF job restarts from the beginning after a kill. The memo keeps the repeat cheap, but the layout work is done again.
- The PDF engine, on an open network, contacted one outside host once per run in our probe; the name suggests telemetry of one of its libraries, and the probe could not see what was sent. Here it runs on an internal network that has no route out, and the run completes without it.
- MCP clients authenticate with a long-lived token. There is no OAuth flow.
- The translation engine is weak on some language pairs. The result says so when the pair is one of them.
- The interface is built for a desktop width.

## Licences

The translation engine and the PDF engine are separate open source projects under AGPL-3.0, run as their own services from images pinned by digest; the source of the PDF engine is attached as a submodule. TODO(placeholder): the licence of this repository and the notices file.
