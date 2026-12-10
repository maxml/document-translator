# Document Translator

A service that takes a document in one language and gives the same document back in another: a PDF comes back as a PDF, a Markdown file as Markdown, a subtitle file as subtitles with its timings.

It is an assessment project for Stark Future and is not affiliated with Stark Future.

> Status. This README is written ahead of the code and is updated as each part lands. A section that is not true yet carries the marker `TODO(placeholder)`; no marker is left at submission. What exists today: the research and the probes, the backlog under `docs/backlog/`, and the decision log in `DECISIONS.md`.

## Who this is for

People who publish the same YouTube channel in several languages: one video, one channel per language. Their document is the transcript. They give a file (or, when it is built, a video link), choose a language, and get the same document back with timestamps kept, so the text can go back onto the video. PDF is supported because the brief requires it and because the same people translate scripts and briefs.

## Start it

```
git clone --recurse-submodules <repository url>
cd document-translator
cp .env.example .env        # put your OpenAI API key into OPENAI_API_KEY
docker compose up --build
```

A clone without `--recurse-submodules` is detected at start and stops within seconds with the command that fixes it: `git submodule update --init --recursive`.

TODO(placeholder): the addresses of the web application, the API, the administrator application and Storybook once compose exists; the first-start time and the disk and memory the stack needs; how to create the first account.

## What it does

1. An upload is received with hard limits on size and time, stored in quarantine, and inspected in a sandbox with no network before anything reads it. A corrupt file, an encrypted or scanned PDF, a file over the limits and an unsupported type each get their own message and a next step.
2. The document is read into one internal structure of blocks. The source language is the one the user named; it is detected only when the field was left empty.
3. A machine translation engine, running locally, translates block by block. Requests to it are memoized, so the same text is never sent twice.
4. Code checks every answer: numbers, placeholders and the shape of the answer. A block that fails a check is flagged.
5. A language model improves only the flagged blocks. This is the stage built on the OpenAI Agents SDK.
6. The document is written back in the structure it came in, and the user sees what was improved, what was kept as source text, and why.

Progress is streamed to the browser while the job runs. The job runs on the server; the page can be closed.

TODO(placeholder): one screenshot of the job screen and one of the result screen.

## Architecture

Two front doors onto one core. The web application talks to the REST API; an editor or agent talks to the MCP server. Both call the same intake package, so a document submitted through either door gets the same limits, the same checks, the same job and the same errors. Neither door reaches the database or the queue on its own.

Behind the doors: an API process, a worker process, PostgreSQL holding the application data and the job queue, the translation engine, the PDF engine and a parser sandbox as long-lived services on internal networks. No application container mounts the Docker socket.

What makes it survive a restart:

- The queue lives in PostgreSQL and a job is enqueued in the same transaction as the row that describes it, so there is no job without its row and no row without its job.
- Every call to the engine or to the model is recorded in an append-only ledger as a reservation before the call and a settlement after it. The role the application uses can insert and read that table and nothing else.
- Every durable write of a handler goes through one function that first checks the handler still holds its queue item at the attempt it fetched. A worker that wakes up after its job was taken cannot write.
- A killed job continues from what the ledger and the memo already hold. A PDF is one unit of recovery: it starts again, and the memo makes the repeat cheap.

TODO(placeholder): the component diagram, the sequence of one job, and the map of the repository (`apps/`, `packages/`, `docs/`), generated from the code.

The reasoning for each technology is in the decision records under `docs/adr/`, each with a probe that can be rerun. The research behind them is under `docs/research/`. TODO(placeholder): both folders are being moved into the repository.

## Why an agent, and why there

The translation itself is not done by a language model. Machine translation is cheap, fast and the same on every run; a model that rewrites a two-hundred-page document is none of those.

The agent sits at the one stage where a plain completion is not enough: improving a block that a check has flagged. To repair it the model has to look things up and verify its own work: the glossary term that applies, how the same term was translated elsewhere in this document, whether the numbers of the source survived, and it has to decide when to stop and keep the source text. Those are tool calls in a loop with a budget, which is what the Agents SDK gives, with the model reached through one gateway so that tests never call the real API.

It is not used for the translation, for splitting the document, or for the checks themselves: each of those has a deterministic answer.

TODO(placeholder): the tools the agent has, the turn and time budgets, and the measured share of blocks that reach it.

## Use it from an editor through MCP

The MCP server exposes three tools: start a translation from a file or a link, read the status or the result of a job, and list recent jobs. A client authenticates with a personal access token of an account; the reasons for a token and not OAuth are in `DECISIONS.md`.

TODO(placeholder): everything below is the intended recipe and is replaced by the exact text that a script runs against the stack, so that the documentation cannot drift from what works.

Step 0, get a token without opening the web interface:

```
tools/token.sh you@example.com 'a password'
```

Step 1, add the server to the client. Claude Code:

```
claude mcp add --transport http document-translator http://localhost:<port>/mcp --header "Authorization: Bearer <token>"
```

Cursor, in `.cursor/mcp.json`:

```
{ "mcpServers": { "document-translator": { "url": "http://localhost:<port>/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

Verify in three steps:

1. Ask the client to list its tools. The three tools of this server are there.
2. Ask it to translate `samples/transcript.md` into Ukrainian. It answers with a job id at once.
3. Ask it for the result of that job. It returns the translated document.

## Testing guide

TODO(placeholder): the commands below are filled in as the suites land. The layers:

- Unit and integration tests per package. They never call the real OpenAI API: the model is behind an interface with a recorded fake, and the translation and PDF engines have stand-in containers.
- Kill tests: a script kills the worker, the API or the whole stack at chosen moments of a job and asserts that the job finishes, that nothing was paid for twice, and that nothing of the dead run is left behind.
- File attacks: corrupt, oversized, wrong type, hostile filenames, a decompression bomb, through both doors, with the same verdict on each.
- The MCP recipe above, run by script against a clean stack.
- A load run with an open model, which is where a stall shows.
- The quality metric on the golden set. It is run on demand and never in CI, because it costs money.

What the reviewers' own steps should show:

| Step | What happens |
| --- | --- |
| Upload a PDF | The job screen shows each stage; the result offers the translated PDF and lists flagged and improved blocks |
| Translate through MCP alone | The recipe above, without the web interface |
| Restart the stack in the middle of a job | The job continues after the restart and finishes; the screen reconnects by itself |
| A corrupt file, a huge file, an unsupported type | Each is refused with its own message and a next step; a huge file is refused before it is read in full |

## Acceptance criteria this project sets for itself

1. Facts survive. Every number, date and name in the source is in the translation, checked by code on every block.
2. A restart costs nothing twice. After a kill at any moment, no engine or model call that was settled is made again, shown by the ledger.
3. Timings survive. A subtitle file comes back with the same number of cues and the same times.

TODO(placeholder): the command and the result for each.

## Translation quality

One metric, measured and reported in `DECISIONS.md`. The judge is a model from a different family than the one it scores and is not calibrated against human labels, so the number compares two versions of this pipeline and is not an absolute grade.

## When it breaks at 3am

TODO(placeholder): where to look first: the health endpoints, the structured logs with a trace id per job, the metrics, the list of dead jobs with their reason codes, and the runbook under `docs/`.

## Limitations, stated up front

- A YouTube link may fail when the service runs on a cloud machine: YouTube refuses many server addresses. Uploading the subtitle file always works. TODO(placeholder): whether the link path is in this version at all; see `DECISIONS.md`.
- YouTube's own auto-translated captions are not used. In the research they were refused with HTTP 429 three times out of three.
- A scanned PDF with no text layer is rejected. There is no OCR.
- A PDF job restarts from the beginning after a kill. The memo keeps the repeat cheap, but the layout work is done again.
- The PDF engine, on an open network, contacts a telemetry host of one of its libraries once per run. Here it runs on an internal network that has no route out, and the run completes without it.
- MCP clients authenticate with a long-lived token in a configuration file. There is no OAuth flow.
- The translation engine is weak on some language pairs. The result says so when the pair is one of them.
- The interface is built for a desktop width.

## Licences

The translation engine and the PDF engine are separate open source projects under AGPL-3.0, attached as submodules or pulled as images pinned by digest, and run as their own services. TODO(placeholder): the licence of this repository and the notices file.
