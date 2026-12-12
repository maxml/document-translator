# Document Translator

A service that takes a document in one language and gives the same document back in another. The document that works today is a Markdown file: it goes in as Markdown and comes back as Markdown, with the structure, code, links and spacing of the original and only the translatable text changed.

You upload the file to a REST API, poll the job until it succeeds, and download the result. A worker translates the document unit by unit with a local machine translation engine, checks every answer, and keeps the source text for any block whose translation fails a check.

This README describes what is in the repository and tested. A part that is not described here is not claimed. What was cut, and why, is in [DECISIONS.md](DECISIONS.md); how AI was used to build it is in [PROMPTS.md](PROMPTS.md).

## Who this is for

People who publish the same material in several languages and need a first translation that keeps the document's shape: the same headings, tables, code and links, with a translation they can check. The first user in mind is a channel owner who publishes the same video in several languages and translates the transcript of each (see "Who this is for" in DECISIONS.md). What this delivery does for that person is narrower: they upload a transcript or script as a Markdown file, name its language, and get the file back in English, Ukrainian or German. Video links, subtitles and speech recognition are not built.

It is not for someone who needs a publishable translation without reading it. The engine is a machine translation engine, and some language pairs are weak. Blocks that fail the checks are kept in the source language and counted, so a reader knows where to look.

## Three acceptance criteria

These are the criteria this delivery sets for itself and is held to. Each names a test that pins it.

1. **The structure comes back.** A Markdown file that is read and written back with no translation is byte-identical to the input, and a translation changes only translatable text: code blocks, front matter, HTML blocks, inline code, link targets and URLs are never altered, and the writer refuses a translation that changes one. Tests: `packages/formats/src/adapters/markdown/round-trip.spec.ts` (`reads and writes the README back byte for byte`, `the structure the user gave comes back`) and `packages/formats/src/adapters/markdown/review-fixes.spec.ts` (`writes a translation that keeps every protected span, in any order, and the source when asked for no language`).
2. **A retry neither duplicates nor loses work, and a killed worker's item is handed out again.** These are pinned by the tests below at the level of the packages and one worker process; a kill-and-restart run of the whole compose stack has not been completed. The same upload with the same `Idempotency-Key` returns the same job and makes no second file, job or queue item, even when five calls race; a worker killed while holding an item loses it for a bounded time only; a text that was already translated is not sent to the engine again. Tests: `packages/intake/src/intake.int.spec.ts` (`five concurrent calls with one key all return the one job, with one upload and one queue item`), `apps/worker/src/runtime/kill.int.spec.ts` (`an item held by a killed worker is fetched again within the stated bound`) and `packages/translate/src/stage.int.spec.ts` (`a second identical job makes zero engine calls and writes no ledger row`).
3. **A bad engine answer never ships as a good translation.** An answer that loses a number, a URL, a placeholder or a Markdown marker, is in the wrong script, or is far too long or short, is not stored in the document or the memo: the block keeps its source text and the job reports it as low confidence. An answer that breaks the protocol (no `translatedText`, or an empty one for a non-empty text) is not a refused answer but an error: the unit is retried and, after the failure maximum, marked dead, and the job fails with `unit_dead`. What is pinned: the adapter throws `engine_bad_output` for such an answer and returns a refusal for the other kind (`packages/engine/src/adapter.spec.ts`), and the worker logs a failing handler and a dead unit (`apps/worker/src/runtime/item-log.spec.ts`); the whole path from a bad answer to a failed job has not been run end to end. Test: `packages/translate/src/stage.int.spec.ts` (`a rejected answer is kept as source, flagged, never stored in the memo, and the job is low confidence`), with the checks themselves under `packages/accepted-translation/src/`.

Whether an accepted translation is good is a separate question, answered by one crude number in the next section.

## Quality, cost and latency

One quality measure: chrF against a reference translation, computed by `node tools/eval/measure.mjs`, which also reports the cost per document from the ledger and p50 and p95 latency with the sample size. It runs a golden set of seven short original documents (English to Ukrainian) through the stack's public API, or through the translation engine alone. A run exits 0 and prints a quality number only when every golden document has its own non-empty, whole translation that scores above its own untranslated copy (8.1 for the corpus on this set); any other outcome is a failure that names the document. A half-translated document is caught by a completeness check on lines and length, which cannot see right-shaped output with wrong content. Through the API the numbers are only valid on a stack with an empty memo: the memo is shared by all accounts, so a second run is served from it and the command then withholds the cost. Measured so far, on the translation engine alone only: chrF 59.2 on seven documents; nothing through the stack, so cost per document and the p95 of a job are not measured. What the measure misses, how the references were made and what was run are in the "Numbers" section of [DECISIONS.md](DECISIONS.md); the raw rows of each run are in `docs/evidence/quality/`. A number that has no run behind it is written there as not measured.

## Architecture

```
          client (curl, any HTTP client)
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

Request path: `POST /jobs` stores the file, parses it through the format port into the internal document, persists the document and its blocks, writes the job and its first queue item in one transaction, and answers `202`. The worker does not read the upload file: it loads the persisted document, cuts it into units of at most 150 characters, translates each unit through the memo and the engine, runs every answer through the acceptance check, and finalizes the document back into Markdown. Each state change is a row in `job_events`.

## Decisions behind it

The short version. The reasons, the alternatives and what each costs are in [DECISIONS.md](DECISIONS.md) and the records in `docs/adr/`.

- **A deterministic machine translation engine drafts; a model is for improving the draft.** A model that rewrites a whole document is slow, costly and different on every run. This README describes the draft step only.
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

`.env.example` holds working local values for everything except two groups. Set `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD` in `.env` only if you want an administrator account created at the first start (the repository ships no default password; leave both empty to create none). `OPENAI_API_KEY` is not needed for what this README describes.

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

The default stack also starts two containers that are not the translator: `web` on http://localhost:3000 and `admin` on http://localhost:3100. They are application skeletons with a health route and a start page, with no upload screen, so the way to translate is the REST API below. The API listens on http://localhost:4000 (liveness at `/healthz/live`, readiness at `/healthz/ready`). Each published port is a variable in `.env.example`; change one line when a port is busy. Several copies of the stack can run side by side with `docker compose -p <name> ...` and their own ports.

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

The status shows the state, `percent`, the unit counts, the source language and who named it, `error_code`, and how many blocks were kept as source (`low_confidence_count`). The download name is `translated-<target>.md`. A request needs an `Idempotency-Key` header; the same key with the same request returns the same job, and with a different request is refused with `idempotency_conflict` (409). Errors are `application/problem+json` with `code`, `title`, `status`, `detail`, `message` and `next_step`. Another account's job and a job that does not exist both answer 404.

## Testing guide

Every package has a Docker-free unit configuration, `jest.config.js`, and the packages and applications that touch the database or the engine also have integration specs. Integration tests start a throwaway PostgreSQL 16 container (pinned by digest in `packages/testing/src/images.json`) per run and give each test file its own database, so they need Docker and nothing else. The tests never call the OpenAI API or any host outside the machine: the shared setup fails a test that opens such a connection.

```
pnpm install --frozen-lockfile
pnpm test                                        # unit tests of every package
pnpm nx run api:test:integration                 # API integration tests (throwaway PostgreSQL 16)
pnpm nx test translate                           # one package
pnpm test:tools                                  # tests of the repository tools, including the measurement command
```

The checks that keep the repository honest: `node tools/gen/all.mjs --check` (generated files are not hand-edited), `node tools/workspace/check.mjs`, `node tools/adr/check.mjs`, `node tools/docs/check.mjs` and `pnpm check:product`. The engine stand-in has its own contract run, and `services/engine-stand-in/stack.sh` starts the stack with it and checks that it answers under the engine's name.

## Walkthrough for a reviewer

What can be tried today, with a Markdown file.

1. Clone fresh with `--recurse-submodules`, copy `.env.example` to `.env`, run `docker compose up --build`.
2. Register, sign in, upload a `.md` file and download the result with the commands above. Compare with the input: only text outside code, links and URLs changed.
3. Try the edge cases. An empty file, a file of an unknown type, a language the engine does not offer, the same source and target, a missing `sourceLanguage`, a missing `Idempotency-Key`, and a file over the size limit are each refused with their own code and a `next_step`, and leave no job.
4. Send the same upload twice with the same key: the same job id comes back. Send a different file with that key: `idempotency_conflict`.
5. Stop and start the worker while a large file is translating. Not proven for the whole stack: the queue's handling of a held item that is never finished is pinned by the kill test named above, at the level of one worker process and a database. A run of the compose stack under kills and restarts has not been completed, so nothing here claims what it shows. Try it, and report what you see.
6. Read the code behind `POST /jobs` (`apps/api/src/jobs`, `packages/intake`) and the state of the job in the database with the queries of the runbook.

## When it breaks at 3am

[docs/runbook/README.md](docs/runbook/README.md): health endpoints, the log fields, the job event log, how to see a stuck job, the queue and ledger queries, and what each failure code means for the operator. Every query in it was run against a database with this repository's migrations applied.

## Known limits

- A process killed between the file write and the transaction that writes the job leaves one stored file with no row and no owner. Nothing removes it.
- Files live on Docker volumes of one host with no replication and no backup.
- The Markdown reader covers a subset of CommonMark. Constructs outside the supported set stay in the document as literal text. It refuses files over 10 MiB, a NUL byte, invalid UTF-8 and block quotes nested deeper than 100.
- The acceptance check knows a fixed list of unit symbols. A spurious word between kept digits, or a word added next to a kept number, passes. The length bounds are working values, not measured ones.
- The engine is weak on some language pairs, and a garbage answer to a plain sentence with no numbers or addresses passes the checks.
- Only English, Ukrainian and German are installed in the engine.
- Uploads are read and parsed inside the API process under a size cap, a nesting cap and a time cap. There is no quarantine, no sandbox and no malware scan.

## Licences

The translation engine is a separate open source project under AGPL-3.0, run as its own service from an image pinned by digest.
