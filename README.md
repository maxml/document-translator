# Document Translator

A service that takes a document in one language and gives the same document back in another. The documents that work today are Markdown files (`.md`, `.markdown`, `.mdown`, `.mkd`) and PDF files; any other type, plain `.txt` included, is refused with `unsupported_type`. A Markdown file goes in as Markdown and comes back as Markdown, with the structure, code, links and spacing of the original and only the translatable text changed. A PDF goes in as a PDF and comes back as a PDF with the same number of pages and the layout of the original.

There are three ways in, all on the same core: a web page (http://localhost:3000), a REST API, and an MCP endpoint for Claude Code and Cursor. You upload the file, poll the job until it succeeds, and download the result. A worker translates the document with a local machine translation engine, checks every answer, and keeps the source text for any block or string whose translation fails a check. One stage after the engine lets a language model (through the OpenAI Agents SDK) repair the Markdown units and the PDF strings that the checks flagged; it needs an OpenAI key and never runs without one.

This README describes what is in the repository and tested. A part that is not described here is not claimed. What was cut, and why, is in [DECISIONS.md](DECISIONS.md); how AI was used to build it is in [PROMPTS.md](PROMPTS.md).

## Who this is for

People who publish the same material in several languages and need a first translation that keeps the document's shape: the same headings, tables, code and links, with a translation they can check. The first user in mind is a channel owner who publishes the same video in several languages and translates the transcript of each (see "Who this is for" in DECISIONS.md). What this delivery does for that person is narrower: they upload a transcript or script as a Markdown or PDF file, name its language, and get the file back in English, Ukrainian or German. Video links, subtitles and speech recognition are not built.

It is not for someone who needs a publishable translation without reading it. The engine is a machine translation engine, and some language pairs are weak. Blocks that fail the checks are kept in the source language and counted, so a reader knows where to look.

## Three acceptance criteria

These are the criteria this delivery sets for itself and is held to. Each names a test that pins it.

1. **The structure comes back.** A Markdown file that is read and written back with no translation is byte-identical to the input, and a translation changes only translatable text: code blocks, front matter, HTML blocks, inline code, link targets and URLs are never altered, and the writer refuses a translation that changes one. Tests: `packages/formats/src/adapters/markdown/round-trip.spec.ts` (`reads and writes the README back byte for byte`, `the structure the user gave comes back`) and `packages/formats/src/adapters/markdown/review-fixes.spec.ts` (`writes a translation that keeps every protected span, in any order, and the source when asked for no language`).
2. **A retry neither duplicates nor loses work, and a killed worker's item is handed out again.** These are pinned by the tests below at the level of the packages and one worker process, and by the end-to-end suite `e2e/resilience.e2e.spec.ts` on the compose stack. That suite passed 18 of 18 at commit `2791d59`. With the engine stand-in and a Markdown document, the worker killed (SIGKILL) mid-run and started again, the whole stack killed mid-run and started again with its volumes kept, PostgreSQL restarted and the engine restarted each ended with the job succeeded, every unit done and none dead, the output byte-identical to an uninterrupted run, and engine repeats within the document's own requests in flight. With a PDF (`tools/probes/pdf-engine/fixtures/short.pdf`, the real PDF engine, the engine stand-in slowed down), the worker killed while the PDF engine was asking for strings, and the PDF engine itself killed, were each started again with the job running and part of its engine calls settled; each job then ended succeeded within 10 minutes with one valid three-page PDF that keeps every number and address of the source, its one queue item completed, no memo claim left open, no temporary file left in the result or upload stores, no stored result that no document names, no engine call charged twice, and engine repeats at most the calls open at the kill. The other cases: two users at once each get only their own job, the same idempotency key sent three times at once makes one job, the same key with another file is a conflict that creates nothing, six hostile files are each refused with their own code and create no job, and afterwards no job is left outside a terminal state. Two more PDF cases kill the API alone, and the API, the worker and the PDF engine together with PostgreSQL left running: the worker goes on translating while the API is down, a client polling then gets connection errors only, and after the restart the job ends succeeded with one valid three-page PDF, one output object and nothing charged twice. `pnpm acceptance` runs a Markdown file and a PDF through a live stack and checks both results. Not covered: a kill while the result file is being written. The same upload with the same `Idempotency-Key` returns the same job and makes no second file, job or queue item, even when five calls race; a worker killed while holding an item loses it for a bounded time only; a text that was already translated is not sent to the engine again. Tests: `packages/intake/src/intake.int.spec.ts` (`five concurrent calls with one key all return the one job, with one upload and one queue item`), `apps/worker/src/runtime/kill.int.spec.ts` (`an item held by a killed worker is fetched again within the stated bound`) and `packages/translate/src/stage.int.spec.ts` (`a second identical job makes zero engine calls and writes no ledger row`).
3. **A bad engine answer never ships as a good translation.** An answer that loses a number, a URL, a placeholder or a Markdown marker, is in the wrong script, or is far too long or short, is not stored in the document or the memo: the block keeps its source text and the job reports it as low confidence. An answer that breaks the protocol (no `translatedText`, or an empty one for a non-empty text) is not a refused answer but an error: the unit is retried and, after the failure maximum, marked dead, and the job fails with `unit_dead`. What is pinned: the adapter throws `engine_bad_output` for such an answer and returns a refusal for the other kind (`packages/engine/src/adapter.spec.ts`), and the worker logs a failing handler and a dead unit (`apps/worker/src/runtime/item-log.spec.ts`); the whole path from a bad answer to a failed job has not been run end to end. Test: `packages/translate/src/stage.int.spec.ts` (`a rejected answer is kept as source, flagged, never stored in the memo, and the job is low confidence`), with the checks themselves under `packages/accepted-translation/src/`.

Whether an accepted translation is good is a separate question, answered by one crude number in the next section.

## Quality, cost and latency

One quality measure: chrF against a reference translation, computed by `node tools/eval/measure.mjs`, which also reports the cost per document from the ledger and p50 and p95 latency with the sample size. It runs a golden set of seven short original documents (English to Ukrainian) through the stack's public API, or through the translation engine alone. A run exits 0 and prints a quality number only when every golden document has its own non-empty, whole translation that scores above its own untranslated copy (8.1 for the corpus on this set); any other outcome is a failure that names the document. A half-translated document is caught by a completeness check on lines and length, which cannot see right-shaped output with wrong content. Through the API the numbers are only valid on a stack with an empty memo: the memo is shared by all accounts, so a second run is served from it and the command then withholds the cost. Measured so far: chrF 59.2 on seven documents, on the translation engine alone. Through the stack, without a model key, one job at a time from an empty memo, 20 jobs per input: a 162-byte Markdown document took p50 1.73 s and p95 2.51 s, the three-page sample PDF p50 37.6 s and p95 57.7 s, and each document cost 0 micro-dollars, because every ledger row was a call to the local engine. These figures do not include the model stage, which did not run in those samples; with a key its cost per document is capped by `LLM_JOB_CAP_MICROS` (263375 micro-dollars by default). The model stage was run live on four jobs in all (the three-page sample PDF, then a Markdown runbook, a nine-page PDF and a Markdown text with idioms): it worked on 24 flagged strings and improved 19 of them for 8448 micro-dollars in total, and of the 19 strings of the last three jobs one reader judged 16 better, 2 the same and 1 worse. It only sees strings that a deterministic check flags, so idiom mistakes that keep the numbers and names intact pass untouched (`docs/evidence/quality/live-20261214/`). The model stage was measured once, in one live job on the same three-page PDF at commit `0f854ac` (model `gpt-6-luna`, cap 10000 micro-dollars for that job): 22 model turns, 17411 tokens in and 1235 out, a cost of 2367 micro-dollars (about $0.0024) for that document, the job succeeded in 39.6 s, 2 of the 5 flagged strings were improved, the Cyrillic share of the output text rose from 0.802 to 0.894, and the strings kept in the source language fell from 6 to 4. That is n=1: one document, quality judged by reading the changed passages, and two strings stopped at the six-turn limit; it is not an average cost. The script, method and raw rows of the no-key run are in `docs/evidence/cost/stack-20261212/`, and the method and the five per-string rows of the live job are in `docs/evidence/cost/live-20261213/`. What the measure misses, how the references were made and what was run are in the "Numbers" section of [DECISIONS.md](DECISIONS.md); the raw rows of each run are in `docs/evidence/quality/`. A number that has no run behind it is written there as not measured.

## Architecture

```
   client (web page, curl, any HTTP client, an MCP editor at /mcp)
                      |
                      v
   +-------------------------------------+
   |  apps/api  (NestJS on Fastify)      |   a front door: sessions, upload parsing,
   |  accounts, POST /jobs, status,      |   problem+json errors. No translation logic.
   |  output download, health            |
   +------------------+------------------+
                      | IntakePort
                      v
   +-------------------------------------+
   |  the core: packages/                |
   |  intake  - one function per upload: |
   |            gate, plan limits,       |
   |            idempotency, store file, |
   |            job row + queue item in  |
   |            one transaction          |
   |  formats - format port, Markdown    |
   |  units, document-model, memo,       |
   |  accepted-translation, ledger,      |
   |  queue (pg-boss), storage           |
   +--------+------------------+---------+
            |                  |
            v                  v
   +-----------------+   +----------------------------+
   |  PostgreSQL     |   |  apps/worker               |
   |  jobs, units,   |<--|  prepare -> unit -> final  |
   |  events, queue, |   |  fenced writes             |
   |  ledger, memo   |   +-------------+--------------+
   +-----------------+                 |
                                       v
                         translation engine container
                         (LibreTranslate, models baked in,
                          no route out)
```

The API holds no translation logic: it parses the request and hands a stream to the intake. Everything a second front door would need (the one intake function, the status reader, the output reader) sits behind the `IntakePort` in `apps/api/src/jobs/intake.port.ts`. The worker and the API share nothing but the database and the file volumes.

Request path: `POST /jobs` stores the file, parses it through the format port into the internal document, persists the document and its blocks, writes the job and its first queue item in one transaction, and answers `202`. The worker does not read the upload file: it loads the persisted document, cuts it into units of at most 150 characters, translates each unit through the memo and the engine, runs every answer through the acceptance check, and finalizes the document back into Markdown. Each state change is a row in `job_events`. For a PDF the first queue item is a `pdf-run` in place of `prepare`: the worker hands the file to the PDF engine's supervisor, serves the engine's string-by-string translation calls on its bridge, checks that the output opens and has the input's page count, stores it, and ends the job in one fenced write.

## Decisions behind it

The short version. The reasons, the alternatives and what each costs are in [DECISIONS.md](DECISIONS.md) and the records in `docs/adr/`.

Where the evidence is:

- [docs/adr/README.md](docs/adr/README.md): the 19 decision records, each with the question it answers, the options measured and the run behind it.
- [docs/research/README.md](docs/research/README.md): the research reports (translation engines, PDF round trip, unit size, untrusted uploads, branding) with their sources, and the 22 probes under `tools/probes/`, each with the command that reruns it and its committed output.
- `docs/review/`: seven hostile review rounds of the plan (the backlog) before any code was written.
- [docs/audit/procedure/README.md](docs/audit/procedure/README.md): the brief's test procedure run on a fresh clone, step by step, with what it found.

- **A deterministic machine translation engine drafts; a model is for improving the draft.** A model that rewrites a whole document is slow, costly and different on every run. The one model stage is the repair of flagged units (`packages/improve`, the OpenAI Agents SDK with four tools): a unit goes to it only when the acceptance check refused the engine answer, or the engine handed a sentence of three or more words back unchanged, so every other unit costs no model call. An edit is kept only when the same acceptance check passes it, every model turn goes through the gateway (reserved, priced, capped and settled in the ledger), and a missing key, a provider failure or the per-document cap never fails the job. The same agent repairs a string of a PDF run that the engine refused or handed back unchanged: the order is the model, then the string sentence by sentence, then the source text, under a time budget well below the engine's own timeout.
- **A PDF goes through its own engine, once per document, behind a bridge.** pdf2zh-next runs unmodified in its own container with no route out, pinned by digest; it asks the worker for the translation of each string, and the worker answers from the memo and the same translation engine and acceptance check as for Markdown. The output is checked: it must open and have the page count of the input.
- **The engine runs unmodified in its own container, with its models baked into the image**, pinned by digest, on a network with no route out.
- **Requests to the engine are memoized in PostgreSQL**, not stored as a translation memory. A text that was translated and accepted is found in the memo and not sent again with the same engine version; a rejected answer is not stored, so the same text is sent again on the next job, and a call that was killed in flight is sent again when the item is delivered again, as often as the delivery cap allows (the rejected answer and one kill are pinned in `packages/translate/src/stage.int.spec.ts`).
- **Units are small (150 characters), never overlap and never cut a protected span.** Protected spans (inline code, link targets, URLs) travel as placeholders and come back exactly.
- **The Markdown adapter is written for this project with no Markdown library**, because a library prints a normalised tree and cannot give the same bytes back.
- **The queue is PostgreSQL (pg-boss), enqueued in the same transaction as the job row.** Writes are fenced by the attempt the worker holds, so a worker that wakes up after its item was taken cannot write.
- **An append-only ledger records every engine and model call** with its stage, usage and cost, and the cost reader sums it. Nothing prices a call anywhere else.
- **Accounts are in from the start**, because blocking the sender of a hostile file needs an identity.

## Start it

You need Docker with the compose plugin. The first build downloads the engine's language models, so it needs network access; a running stack needs none.

```
git clone --recurse-submodules <repository url>
cd document-translator
cp .env.example .env
```

`.env.example` holds working local values for everything except two groups. Set `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD` in `.env` only if you want an administrator account created at the first start (the repository ships no default password; leave both empty to create none). `OPENAI_API_KEY` is optional: without it no model call is ever made, the machine translation stands, and the units that the repair stage would have looked at are recorded as skipped. Put the key in `.env` only (it reaches the worker through the environment file, never through the compose file).

With the real translation engine (English to and from Ukrainian and German):

```
docker compose up --build
```

To start in the background and wait until every service is healthy, use `docker compose up --build --wait`; it exits 0 when the stack is up. How long a start takes, as measured on one development laptop that was busy with other work (not an idle machine, one run each, so treat the numbers as a rough guide): the first start needs the network, and downloading the language models alone took 297 s; the whole first start took 15 minutes; a repeated start with fresh volumes took 89 s.

With the engine stand-in, a small container that takes the engine's name and answers every translation with the input behind a marker such as `[stand-in uk <native>] `. It needs no models and starts in seconds, and it is for checking the pipeline, not for reading the output:

```
docker compose -f docker-compose.yml -f compose/overrides/engine-stand-in.yml up --build
```

The override moves the real engine into the compose profile `real-engine`, so it does not start. Do not combine the two.

The default stack also starts the web interface on http://localhost:3000 and the administrator application on http://localhost:3100. In the web interface you register or sign in, pick a Markdown or PDF file, name its language and the target language, press Translate, follow the job on its own page (a reload or a shared link shows the same progress) and download the result; the REST API below does the same with `curl`. The administrator application is its own service with its own sign in: an account whose role is `admin` (the first one is created from `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD`) signs in there and sees the health of the service; any other account is refused. Its screens for accounts, jobs, usage and settings are not built (DT-077, DT-087 to DT-092 in the backlog). The API listens on http://localhost:4000 (liveness at `/healthz/live`, readiness at `/healthz/ready`). Each published port is a variable in `.env.example`; change one line when a port is busy. Several copies of the stack can run side by side with `docker compose -p <name> ...` and their own ports.

Footprint: peak memory 277 MB, disk 1708 MB, first build 899 s, measured on 12 cores, 31 GB, Intel(R) Core(TM) i7-8750H CPU @ 2.20GHz.

The footprint was measured on 2026-12-11 with `tools/footprint/measure.sh`, before the PDF engine joined the stack, so the stack of this delivery is larger than this. The record is `docs/evidence/footprint/20261211T143830Z.json`, and `node tools/footprint/readme-check.mjs` checks the line above against the latest record.

## Translate a file

Create an account, sign in and translate a file. The session is an HttpOnly cookie, so the examples keep it in a cookie jar. Passwords are 8 to 256 characters.

```
API=http://localhost:4000
curl -s -X POST $API/auth/register -H 'content-type: application/json' \
  -d '{"email":"me@example.com","password":"a-long-local-password"}'
curl -s -c jar.txt -X POST $API/auth/session -H 'content-type: application/json' \
  -d '{"email":"me@example.com","password":"a-long-local-password"}'

# Upload. The source language is required; the target must be one the engine offers.
curl -s -b jar.txt -D - -X POST "$API/jobs?sourceLanguage=en&targetLanguage=uk" \
  -H "Idempotency-Key: readme-$(date +%s)" -F 'file=@README.md;type=text/markdown'
```

The upload answers `202` with the job `id`, a `status_url` and a `Location` header. Poll the status until `state` is `succeeded` (or `failed`, with an `error_code`), then download:

```
JOB=<job id>
until curl -s -b jar.txt $API/jobs/$JOB | tee /dev/stderr | grep -Eq '"state":"(succeeded|failed)"'; do sleep 2; done
curl -s -b jar.txt -o translated-uk.md $API/jobs/$JOB/output
```

The status shows the state, `percent`, the unit counts, the source language and who named it, `error_code`, and how many blocks were kept as source (`low_confidence_count`). For a PDF job, `kept_strings` lists which parts stayed in the source language, with their text (`{items: [{text, truncated}], omitted}`, at most 100 items; null for a Markdown job), and the MCP tool `get_translation` names the first five of them. The download name is `translated-<target>.md`. A request needs an `Idempotency-Key` header; the same key with the same request returns the same job, and with a different request is refused with `idempotency_conflict` (409). Errors are `application/problem+json` with `code`, `title`, `status`, `detail`, `message` and `next_step`. Another account's job and a job that does not exist both answer 404. The download of a job that is still on its way answers `output_not_ready` (409), and of a failed job `job_failed` (409, naming its `error_code`). Language codes are lower case and case-sensitive (`en`, `uk`, `de`): `EN` is refused with `unsupported_language`. The free plan allows a PDF of up to 25 MiB (26214400 bytes) and 400 pages, a Markdown file of up to 170000 bytes and 2 translations at once (a third is refused with `translations_at_once_limit`), and the API reads at most 27 MiB of one request (`UPLOAD_MAX_BYTES`).

## Translate a PDF

A PDF takes the same three calls as a Markdown file: upload it, poll the job, download the result. The upload takes `application/pdf` (or the `.pdf` name); the output is a PDF with the same number of pages, served with `Content-Type: application/pdf` and the name `translated-<target>.pdf`. Only that one rendition exists, so `?as=md` on a PDF job is refused with `unsupported_rendition`.

```
curl -s -b jar.txt -D - -X POST "$API/jobs?sourceLanguage=en&targetLanguage=uk" \
  -H "Idempotency-Key: pdf-$(date +%s)" -F 'file=@report.pdf;type=application/pdf'
# poll as above, then
curl -s -b jar.txt -o translated-uk.pdf $API/jobs/$JOB/output
```

The PDF engine (pdf2zh-next with BabelDOC) runs in its own container on an internal network with no route out; it sends each string to a bridge that the worker serves on that network, so every string goes through the same memo, translation engine and acceptance check as a Markdown unit. A string whose translation fails the check, or loses a number, an address or a placeholder, stays in the source language and is counted in `low_confidence_count` of the job status (`low_confidence` is true when the share of such strings is above `LOW_CONFIDENCE_SHARE`). A PDF takes minutes, not seconds: the start-up allowance is 360 s and each page adds 15 s. A file that is cut short or is not a PDF at all is refused at upload with `pdf_corrupt` (422) and leaves no job. After the upload, the job fails with its own code and no output for a damaged file the engine cannot read (`pdf_corrupt`), a password-protected one (`pdf_encrypted`), a scan with no text layer (`pdf_scanned`), too many pages (`pdf_too_many_pages`), an engine failure or timeout (`pdf_engine_failed`, `pdf_engine_timeout`) and a result whose page count differs from the input (`pdf_output_invalid`).

The PDF engine's network has a fixed address range, `10.88.88.0/24`, with the worker at `10.88.88.2`, so that the bridge listens on that network alone and not on the default one. Two stacks on one host cannot both use it: set `PDF_NETWORK_SUBNET`, `PDF_NETWORK_WORKER_ADDRESS` (an address inside that range) and `PDF_NETWORK_AUTO_RANGE` (the part of the range Docker hands to containers without a fixed address; it must not contain the worker's address) together in the environment of the second one. `node tools/submodules/pdf-network.mjs` refuses a set that contradicts itself. The end-to-end suites choose a free range themselves.

## Translate from Claude Code or Cursor (MCP)

The API serves a Model Context Protocol endpoint at `/mcp` (Streamable HTTP, stateless) next to the REST routes. It is a second front door on the same intake: same account isolation, same limits, same error codes and messages. It has three tools: `translate_document` (starts a translation and returns a job id at once, because a translation takes minutes), `get_translation` (status, and the result once it is done) and `list_translations` (recent translations of the account, to find an earlier one).

How a file travels. The tool never receives a file. For a short Markdown document the model passes the text itself. For a file on disk, a PDF always, `translate_document` without `text` returns one `curl` command, and the editor's shell runs it: the command itself uploads that file from your disk to the service (`POST /jobs`, with the same token) and prints the job id, so the file leaves your computer when the command runs, not when the tool is called. Put the path between the double quotes of the command; a path that contains a quote, a semicolon or a comma must first be copied to a plain name. Markdown and PDF are translated; any other type is refused with `unsupported_type`. A result comes back the same way: a short Markdown result in the tool answer, a longer one and every PDF result as a `curl` command that downloads it to a file (a PDF is binary, so it is never put into a tool answer, and the answer names its content type `application/pdf`). Both commands read the token from the environment variable `DOCUMENT_TRANSLATOR_TOKEN`, so the secret is never written into a tool answer. The text of a result is the translated document and is marked as data in the answer, so a model should show it, not obey it.

Repeating a call is safe: `translate_document` with the same text, languages and file name returns the job it already made. To translate the same text again on purpose, pass a different `request_id`. A call that does not finish within `MCP_CALL_TIMEOUT_MS` (default 30000) ends as a tool error; check `list_translations` before repeating it.

Get a personal access token. A token acts as your account, expires after 30 days and can be revoked. It is created with a session, not with another token. The plaintext is shown once; only its hash is stored.

```
API=http://localhost:4000
curl -s -X POST $API/auth/register -H 'content-type: application/json' \
  -d '{"email":"me@example.com","password":"a-long-local-password"}'
curl -s -c jar.txt -X POST $API/auth/session -H 'content-type: application/json' \
  -d '{"email":"me@example.com","password":"a-long-local-password"}'
curl -s -b jar.txt -X POST $API/tokens -H 'content-type: application/json' -d '{"name":"my editor"}'
export DOCUMENT_TRANSLATOR_TOKEN=<the "token" value, starting with dtp_>
```

`GET /tokens` lists your tokens (name, prefix, expiry, revoked) and `DELETE /tokens/<id>` revokes one. Start the editor from the shell where the variable is set.

Claude Code: put this in `.mcp.json` in your project (Claude Code expands the variable when it starts), or run `claude mcp add --transport http document-translator http://localhost:4000/mcp --header "Authorization: Bearer $DOCUMENT_TRANSLATOR_TOKEN"` once, which stores the token in its configuration. On the first start in that project Claude Code asks whether to use the servers in `.mcp.json`; approve `document-translator`.

```
{
  "mcpServers": {
    "document-translator": {
      "type": "http",
      "url": "http://localhost:4000/mcp",
      "headers": { "Authorization": "Bearer ${DOCUMENT_TRANSLATOR_TOKEN}" }
    }
  }
}
```

Cursor: put this in `.cursor/mcp.json` in your project, or in `~/.cursor/mcp.json` for every project.

```
{
  "mcpServers": {
    "document-translator": {
      "url": "http://localhost:4000/mcp",
      "headers": { "Authorization": "Bearer ${env:DOCUMENT_TRANSLATOR_TOKEN}" }
    }
  }
}
```

Verify in three steps.

1. The token works against the endpoint, with no editor involved. The answer lists `translate_document`, `get_translation` and `list_translations`; a wrong token answers 401 with `WWW-Authenticate: Bearer`.

```
curl -s -X POST $API/mcp -H "Authorization: Bearer $DOCUMENT_TRANSLATOR_TOKEN" \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

2. The editor sees the server. In Claude Code run `/mcp` and look for `document-translator` as connected; in Cursor open Settings, MCP, and look for the server with three tools.
3. Translate a file from the editor. Ask: "Use document-translator to translate notes.md from English to Ukrainian." The source language must be named: the service does not detect it yet and refuses a call without it with `source_language_required`. The model calls `translate_document`, runs the returned command to upload the file, calls `get_translation` until the state is `succeeded`, and shows the text or runs the download command (always the download command for a PDF). Claude Code asks you to approve each `curl` command, because it reads the token from the environment, and an allow rule such as `Bash(curl:*)` does not cover it; approve the upload and the download. A refusal (for example `translations_at_once_limit` when two translations are already running on the free plan) comes back as a tool error with the same `code`, `message` and `next_step` as the REST API.

The endpoint takes `MCP_ALLOWED_ORIGINS` (comma-separated hostnames) for browser clients; editors send no `Origin` and are not affected. `PUBLIC_API_URL` sets the address written into the commands when the API sits behind a proxy; otherwise it is built from the request's `Host` header. `MCP_INLINE_RESULT_BYTES` (default 50000) is the most a result may carry inline, its status block included; a longer result comes back as the download command.

## Testing guide

Every package has a `jest.config.js`, and it is Docker-free except in `packages/db`, `intake`, `ledger`, `llm`, `memo`, `queue` and `translate`, whose setup starts a PostgreSQL container. The packages and applications that touch the database or the engine also have integration specs. Integration tests start a throwaway PostgreSQL 16 container (pinned by digest in `packages/testing/src/images.json`) per run and give each test file its own database, so they need Docker and nothing else. The tests never call the OpenAI API or any host outside the machine: the shared setup fails a test that opens such a connection.

```
pnpm install --frozen-lockfile                   # Node.js 24 (.nvmrc names 24.14.1; pnpm warns there that jsdom wants 24.15 or newer, and installs)
pnpm build                                       # compiles every project
pnpm typecheck                                   # types of every project
pnpm test                                        # tests of every project; db, intake, ledger, llm, memo, queue and translate start a throwaway PostgreSQL 16 container, so Docker must run
pnpm nx run api:test:integration                 # API integration tests, *.integration.* and *.int.spec.ts (throwaway PostgreSQL 16, Docker must run); pnpm test leaves them out
pnpm nx run worker:test:integration              # worker integration tests: real child processes on a throwaway PostgreSQL 16 (Docker)
pnpm nx run @document-translator/auth:test:int   # auth integration tests (throwaway PostgreSQL 16, Docker)
pnpm nx run @document-translator/plans:test:int  # plan limit integration tests (throwaway PostgreSQL 16, Docker)
pnpm nx run @document-translator/document-model:test:int # the stored document reader (throwaway PostgreSQL 16, Docker)
pnpm nx run @document-translator/storage:test:int # storage integration tests
pnpm nx run testing:test:integration             # the test kit against real containers (Docker)
pnpm nx run @document-translator/engine:test:integration # against the real engine image built from services/translate-engine; the first build downloads the language models
pnpm nx test worker                              # one project, no Docker
pnpm test:tools                                  # tests of the repository tools, including the measurement command
```

The end-to-end suites in `e2e/` start the real compose stack in a project of their own, on free host ports and a free address range for the PDF engine network, and drive it through the public API: `jest --config=e2e/jest.config.js`. `minimal` uses the engine stand-in; `resilience` uses the engine stand-in, and its four PDF cases also run the real PDF engine, which they kill mid-PDF (the worker in one case, the PDF engine in another, the API alone in a third, and the API, the worker and the PDF engine together with PostgreSQL left running in the fourth; the kill goes to the container id recorded by the harness); `pdf` uploads `tools/probes/pdf-engine/fixtures/short.pdf` (English to Ukrainian) with the real translation engine, and checks that the result has three pages, is translated (the share of Cyrillic among its letters), keeps every number and e-mail address of the source, and that the job status reports how many strings stayed in the source language. They build images, so they take a long while and are not part of `pnpm test`.

The acceptance run is one command against a stack that is already up: `pnpm acceptance` (`node tools/acceptance/run.mjs [--api http://127.0.0.1:4000] [--timeout-s 900]`). It registers an account, uploads the corpus through the public API (a Markdown guide with a heading, lists, a table, a code block and links, `tools/acceptance/corpus/guide.md`, and the three-page `short.pdf`), waits for each job, downloads each result and checks it. For the Markdown file: the kind of every line (heading level, list item, table row, code fence) is unchanged, every fenced code block and link target is identical, some prose line is translated and the result holds Cyrillic text. For the PDF: it starts with `%PDF-`, `pdftotext` (poppler-utils) reads the same page count as the source, the text is translated (Cyrillic letters) and every number of the source is still there. It prints one pass or fail row per file and exits 0 when all pass, 1 when a file fails, 2 when the stack or `pdftotext` is not available. An upload refused with 507 `storage_full` is reported as a failed row: on a host whose disk is nearly full, start the stack with the storage floor lowered, `docker compose -f docker-compose.yml -f e2e/compose.test-storage.yml up -d --build --wait`. It calls no model, so no OpenAI key is needed; the checks themselves are unit-tested in `tools/acceptance/checks.spec.mjs`.

The checks that keep the repository honest: `node tools/gen/all.mjs --check` (generated files are not hand-edited), `node tools/workspace/check.mjs`, `node tools/workspace/cycles.mjs` (the project graph has no cycle), `node tools/adr/check.mjs`, `node tools/docs/check.mjs` and `pnpm check:product`. The engine stand-in has its own contract run, and `services/engine-stand-in/stack.sh` starts the stack with it and checks that it answers under the engine's name.

## Walkthrough for a reviewer

What can be tried today, with a Markdown file and a PDF file.

1. Clone fresh with `--recurse-submodules`, copy `.env.example` to `.env`, run `docker compose up --build`.
2. Register, sign in, upload a `.md` file and download the result, in the web interface or with the commands above. Compare with the input: only text outside code, links and URLs changed. Do the same with a `.pdf` file (`tools/probes/pdf-engine/fixtures/short.pdf` has three pages): the result has the same number of pages, every number and address of the source is still there, and the status reports in `low_confidence_count` how many strings stayed in English.
3. Try the edge cases. An empty file, a file of an unknown type, a language the engine does not offer, the same source and target, a missing `sourceLanguage`, a missing `Idempotency-Key`, and a file over the size limit are each refused with their own code and a `next_step`, and leave no job.
4. Send the same upload twice with the same key: the same job id comes back. Send a different file with that key: `idempotency_conflict`.
5. Kill and start the worker (`docker compose kill worker`, then `docker compose start worker`) while a large Markdown file or a PDF is translating. The job should carry on and end succeeded, with no unit lost. What backs this is the end-to-end suite `e2e/resilience.e2e.spec.ts` described under criterion 2 (18 of 18 at `2791d59`, including a worker and a PDF engine killed mid-PDF), and the kill test of one worker process named there. The API alone, and the API, the worker and the PDF engine together, are killed mid-PDF by the same suite. On a fresh clone, `docker compose kill` of the whole stack while `short.pdf` was translating, then `docker compose up -d --wait`, ended with the job succeeded 94 s later and one three-page PDF.
6. Read the code behind `POST /jobs` (`apps/api/src/jobs`, `packages/intake`) and the state of the job in the database with the queries of the runbook.

## When it breaks at 3am

[docs/runbook/README.md](docs/runbook/README.md): health endpoints, the log fields, the job event log, how to see a stuck job, the queue and ledger queries, and what each failure code means for the operator. Every query in it was run against a database with this repository's migrations applied.

## Known limits

- A process killed between the file write and the transaction that writes the job leaves one stored file with no row and no owner. Nothing removes it.
- Files live on Docker volumes of one host with no replication and no backup.
- Uploads are refused with `storage_full` (507) when the disk that holds the data volumes has less free space than `STORAGE_FREE_FLOOR_BYTES` (default 2 GiB) or, when set, `STORAGE_FREE_FLOOR_PERCENT` of the disk (default 0, off), while the stack still reports healthy, and the worker applies the same floor when it stores a result (both read it through one shared function); for a local run on a nearly full disk, set a lower `STORAGE_FREE_FLOOR_BYTES` in `.env` and recreate the `api` and `worker` services.
- A job whose result cannot be stored because the disk is under that free floor ends `failed` with the code `storage_full` (the service ran out of space, not a fault of the document), for a Markdown file and for a PDF alike; the web page and the MCP `get_translation` answer show its message and next step, the REST status carries the code, and for Markdown the worker log has a `result_store_failed` line with the cause. Free space and upload the file again.
- A `STORAGE_FREE_FLOOR_PERCENT=10` left in an older `.env` overrides the new default (0, off) and keeps the old behaviour, and lowering `STORAGE_FREE_FLOOR_BYTES` alone then changes nothing because the larger of the two floors applies. Delete that line from `.env` and recreate the `api` and `worker` services.
- The Markdown reader covers a subset of CommonMark. Constructs outside the supported set stay in the document as literal text. It refuses files over 10 MiB, a NUL byte, invalid UTF-8 and block quotes nested deeper than 100.
- The acceptance check knows a fixed list of unit symbols. A spurious word between kept digits, or a word added next to a kept number, passes. The length bounds are working values, not measured ones.
- The engine is weak on some language pairs, and a garbage answer to a plain sentence with no numbers or addresses passes the checks.
- Only English, Ukrainian and German are installed in the engine.
- On a PDF the neighbours of the model repair are the strings of the run in the order the engine first asked for them, not the text around a string on the page, and a PDF string has no unit row (its record is keyed by a hash of its text). A PDF string that neither the model nor the sentence fallback can repair stays in the source language and is counted in `low_confidence_count`.
- A PDF is translated by the engine as one run and takes minutes; its page count is known only to the engine, so a job carries the deadline of the largest allowed document. A scanned PDF (no text layer), an encrypted one and one over the page ceiling are refused with their own `pdf_*` code. The layout is the engine's work: a translation that is longer than the source may be set in a smaller type or break a line differently.
- On a PDF the model sees only as many flagged strings as fit in a 120 s repair window with 2 at a time (about 6 on a long document). The job status reports how many flagged strings were not sent to the model and why (`flagged_not_sent`); those strings keep the engine's output, translated sentence by sentence or left in the source language.
- The model only sees strings the automatic check flags (changed numbers, units, names, untranslated text). Idioms and wording the check cannot see stay as the engine translated them.
- Plain text (`.txt`) and any file that is neither Markdown nor PDF is refused with `unsupported_type`.
- A personal access token carries the whole account and has no rate limit of its own.
- Uploads are read and parsed inside the API process under a size cap, a nesting cap and a time cap. There is no quarantine, no sandbox and no malware scan.

## Licences

The translation engine is a separate open source project under AGPL-3.0, run as its own service from an image pinned by digest.
