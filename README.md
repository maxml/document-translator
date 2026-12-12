# Document Translator

A service that takes a document in one language and gives the same document back in another. In this delivery the document is a Markdown file: it goes in as Markdown and comes back as Markdown, with the structure, code, links and spacing of the original and only the translatable text changed.

You upload the file to a REST API, poll the job until it succeeds, and download the result. A worker translates the document unit by unit with a local machine translation engine, checks every answer, and keeps the source text for any block whose translation fails a check.

## Start it

You need Docker with the compose plugin. The first build downloads the engine's language models, so it needs network access; a running stack needs none.

```
git clone --recurse-submodules <repository url>
cd document-translator
cp .env.example .env
```

`.env.example` holds working local values for everything except two groups. Set `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD` in `.env` only if you want an administrator account created at the first start (the repository ships no default password; leave both empty to create none). `OPENAI_API_KEY` may stay empty: no model call is made then, the machine translation stands, and the readiness endpoint reports the provider key as degraded.

With the real translation engine (English to and from Ukrainian and German):

```
docker compose up --build
```

With the engine stand-in, a small container that takes the engine's name and answers every translation with the input behind a marker such as `[stand-in uk <native>] `, where `<native>` is the target's own short name (the letters U+0443 U+043A for `uk`). It needs no models and starts in seconds, and it is for checking the pipeline, not for reading the output:

```
docker compose -f docker-compose.yml -f compose/overrides/engine-stand-in.yml up --build
```

The override moves the real engine into the compose profile `real-engine`, so it does not start. Do not combine the two.

The API listens on http://localhost:4000 (liveness at `/healthz/live`, readiness at `/healthz/ready`). Each published port is a variable in `.env.example`; change one line when a port is busy. Several copies of the stack can run side by side with `docker compose -p <name> ...` and their own ports.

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

The upload answers `202` with `{"id": "<job id>", "state": "queued", "status_url": "/jobs/<job id>"}` and a `Location` header. Then poll the status until `state` is `succeeded` (or `failed`, with an `error_code`), and download the output:

```
JOB=<job id>
until curl -s -b jar.txt $API/jobs/$JOB | tee /dev/stderr | grep -Eq '"state":"(succeeded|failed)"'; do sleep 2; done
curl -s -b jar.txt -o translated-uk.md $API/jobs/$JOB/output
```

The status shows the state (`received`, `checking`, `queued`, `running`, `succeeded`, `failed`; `cancelled` exists in the table and nothing sets it), `percent`, the unit counts, the source language and who named it, `error_code`, and how many blocks were kept as source (`low_confidence_count`). The download name is `translated-<target>.md`.

## What it does today

- Upload is one request: `POST /jobs` takes the file as a multipart body and the languages as query parameters, `sourceLanguage` and `targetLanguage`. The API reads at most 27 MiB (`UPLOAD_MAX_BYTES` changes it), refuses a declared length over that before reading a byte, and stops an endless body when the count passes the ceiling. The plan of the account sets the real limit: the free plan takes a text file up to 170000 bytes and two translations in flight at once. An empty file, an unknown type, a language the engine does not offer and the same source and target are refused with their own error.
- A request needs an `Idempotency-Key` header (1 to 255 printable ASCII characters). The same key with the same request returns the same job; a different request under the same key is refused with `idempotency_conflict` (409). The intake function keeps this rule in its own transaction, so a retried upload never makes a second job.
- Files go through a format port. One adapter ships, Markdown, written for this project with no Markdown library, because a library prints a normalised tree and cannot give the same bytes back. Everything that is not translatable text stays in the document as it was, and a document read and written without translation is byte-identical to the input. Code blocks, front matter, HTML blocks and link definitions are never translated; inline code, link targets, autolinks and URLs are protected inside the text.
- The document is cut into units of at most 150 characters (`UNIT_MAX_CHARS`), at sentence ends, then word boundaries, never inside a protected span or a run of digits. Each unit is one engine request. Protected spans travel as placeholders and are put back exactly; an answer that lost or invented a placeholder is rejected.
- Engine requests are memoized in PostgreSQL under a key built from the text, the language pair, the engine version and the model checksum. The same text is never sent to the engine twice, also when two workers ask at the same moment, and a job resumed after a kill finds its finished units in the memo.
- Every translated block goes through one acceptance check before it enters the document. It compares numbers (read by each language's convention), unit symbols from a fixed list, identifiers, URLs, code spans, placeholders and Markdown structure markers, and refuses an empty answer, the source copied back, the wrong script and a length ratio outside 0.6 to 1.6. A block that fails keeps its source text, its unit answers are dropped from the memo, and the status counts it in `low_confidence_count`. A short unchanged answer may be a name and is accepted, but a document of which at least half of the letters came back unchanged is marked `low_confidence` with every unchanged block counted.
- The job runs in a worker on a PostgreSQL-backed queue, enqueued in the same transaction as the job row. Writes are fenced by the attempt the worker holds, so a worker that wakes up after its item was taken cannot write. A killed worker's item is picked up again within the queue expiry plus the supervision interval, a unit that fails or is delivered too often is marked dead and fails the job with `unit_dead`, a job past its deadline fails with `job_deadline_exceeded`, and SIGTERM releases the item in hand without counting a failure.
- One stage uses the OpenAI Agents SDK with tool calling: the repair of flagged units after the engine (`packages/improve`). A unit goes to the agent only when the acceptance check refused the engine answer, or the engine handed a sentence of three or more words back unchanged; every other unit costs no model call. The agent is an `@openai/agents` `Agent` run by the SDK `Runner` with four tools (`get_neighbours`, `lookup_term`, `check_translation`, `propose_edit`), and its model is an adapter of the gateway, so every turn is reserved, priced, capped and settled in the ledger like any other call, and the SDK has no client of its own. An edit is kept only when the same acceptance check passes it; otherwise the machine translation (or the source, when the engine answer was refused) stays and the unit is marked. The provider failing, timing out, refusing, the per-document cap, and a missing `OPENAI_API_KEY` never fail the job: the record in `improvements` says `skipped` with the reason. Each paid turn is stored in the same fenced write that settles it, so a unit delivered again replays its stored turns and asks the provider only for the first turn without a stored answer. The same agent repairs a string of a PDF run that the engine refused or handed back unchanged (the order is the model, then the string sentence by sentence, then the source text), under a time budget well below the engine's own timeout. Why here and not elsewhere is in `DECISIONS.md`.
- Errors are `application/problem+json` with `code`, `title`, `status`, `detail`, `message` and `next_step`. Another account's job and a job that does not exist both answer 404.
- Accounts have sessions per audience, a default-deny guard on every route, sign-in rate limits, and per-account plan limits read at admission.

## Not in this delivery

| Not built | Why |
| --- | --- |
| Web interface | Deadline; minimal end-to-end scope. The web container starts, and the API is the only front door. |
| PDF | Deadline; minimal end-to-end scope. Only the Markdown adapter is wired in. |
| Subtitle files, video links, transcripts, speech recognition | Deadline; minimal end-to-end scope. |
| Token screen, token scopes | Deadline; minimal end-to-end scope. A token is created, listed and revoked through `/tokens` (see the MCP section) and carries the whole account. |
| Administrator application | Deadline; minimal end-to-end scope. The first administrator is created at start-up, and the role gates only the sign-in routes `/admin/session` and `/admin/me`. |
| Payments and plan upgrade | Deadline; minimal end-to-end scope. Every account is on the free plan. |
| Load tests | Deadline; minimal end-to-end scope. |
| Glossary, term sheet and a route for improvement records | Deadline; minimal end-to-end scope. The repair agent has no glossary tool and no document-level term sheet (it reads the earlier sentences of the document instead). Its records are in the table `improvements`, and the job events carry one `improvement` event per handled unit; `GET /jobs/:id/improvements` is not built. |
| Source language detection | Deadline; minimal end-to-end scope. A request without `sourceLanguage` is refused before anything is stored, with `source_language_required` (400). |
| Job list and cancel | Deadline; minimal end-to-end scope. A job runs to its end or its deadline, and is read by its id. |
| Separate upload route (`POST /uploads`) | Deadline; minimal end-to-end scope. The file travels with the create request. |
| OpenAPI file and its drift check | Deadline; minimal end-to-end scope. The routes are described in `docs/contracts/rest-api.md`; a description generated from the running code is served at `/docs`, and no committed file or check pins it. |
| Upload history states `receiving` and `rejected` | Deadline; minimal end-to-end scope. The upload row is written together with the job, so a refused file leaves no row; the states exist in the table and nothing sets them. |
| Progress stream, flagged-block list in the status | Deadline; minimal end-to-end scope. The status carries counts, with `improved_blocks` among them; the `improvements` link in it has no route behind it yet. |

## Known limits

- A process killed between the file write and the transaction that writes the job leaves one stored file with no row and no owner. Recovery of such files is not built.
- Files live on Docker volumes of one host with no replication, no backup, and no power-cut guarantee. Losing the host or the volume loses the files.
- The Markdown reader covers a subset of CommonMark. An empty list item (a marker with no text) is read as a paragraph, and a list continuation line is attached to the paragraph above it rather than parsed as a nested block. Constructs outside the supported set stay in the document as literal text. The reader refuses files over 10 MiB, a NUL byte, invalid UTF-8 and block quotes nested deeper than 100.
- The acceptance check knows a fixed list of unit symbols (pressure, force, electrical, energy, volume, with prefixes). Spelled forms are not recognised, so `km` answered as a word is refused, and a unit outside the list is not compared. A spurious word between kept digits, or a word added next to a kept number, passes. The length bounds are working values, not measured ones.
- The engine is identified by `TRANSLATE_ENGINE_IMAGE_DIGEST` and `TRANSLATE_ENGINE_MODELS_CHECKSUM`, not by a model version: a changed model file under the same digest and language list would not change the engine version in the memo key. The model checksums prove the files did not change since they were first downloaded, not that they are the authors' files.
- The engine is weak on some language pairs, and a garbage answer to a plain sentence with no numbers or addresses passes the checks.
- One unit belongs to exactly one block and small adjacent blocks are not grouped, so each short block is its own engine request.
- The output download name is `translated-<target>.md`: the sender's file name is not stored.
- The request log of the engine stand-in and its scripted failures are for tests; its control routes are not authenticated and the network is the only protection, so the override publishes no port.

## Translate from Claude Code or Cursor (MCP)

The API serves a Model Context Protocol endpoint at `/mcp` (Streamable HTTP, stateless) next to the REST routes. It is a second front door on the same intake: same account isolation, same limits, same error codes and messages. It has three tools: `translate_document` (starts a translation and returns a job id at once, because a translation takes minutes), `get_translation` (status, and the result once it is done) and `list_translations` (recent translations of the account, to find an earlier one).

How a file travels. The tool never receives a file. For a short Markdown or text document the model passes the text itself. For a file on disk, `translate_document` without `text` returns one `curl` command, and the editor's shell runs it: the command itself uploads that file from your disk to the service (`POST /jobs`, with the same token) and prints the job id, so the file leaves your computer when the command runs, not when the tool is called. Put the path between the double quotes of the command; a path that contains a quote, a semicolon or a comma must first be copied to a plain name. Only Markdown and plain text are translated so far. A result comes back the same way: a short text result in the tool answer, a longer one as a `curl` command that downloads it to a file. Both commands read the token from the environment variable `DOCUMENT_TRANSLATOR_TOKEN`, so the secret is never written into a tool answer. The text of a result is the translated document and is marked as data in the answer, so a model should show it, not obey it.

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

Claude Code: put this in `.mcp.json` in your project (Claude Code expands the variable when it starts), or run `claude mcp add --transport http document-translator http://localhost:4000/mcp --header "Authorization: Bearer $DOCUMENT_TRANSLATOR_TOKEN"` once, which stores the token in its configuration.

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
3. Translate a file from the editor. Ask: "Use document-translator to translate notes.md from English to Ukrainian." The source language must be named: the service does not detect it yet and refuses a call without it with `source_language_required`. Only Markdown is accepted so far; any other type is refused with `unsupported_type`. The model calls `translate_document`, runs the returned command to upload the file, calls `get_translation` until the state is `succeeded`, and shows the text or runs the download command. A refusal (for example `translations_at_once_limit` when two translations are already running on the free plan) comes back as a tool error with the same `code`, `message` and `next_step` as the REST API.

The endpoint takes `MCP_ALLOWED_ORIGINS` (comma-separated hostnames) for browser clients; editors send no `Origin` and are not affected. `PUBLIC_API_URL` sets the address written into the commands when the API sits behind a proxy; otherwise it is built from the request's `Host` header. `MCP_INLINE_RESULT_BYTES` (default 50000) is the most a result may carry inline, its status block included; a longer result comes back as the download command.

## Tests

Every package has a `jest.config.js` (`jest.config.cjs` in `packages/ui`, `services/engine-stand-in` and `services/translate-engine`), and it is Docker-free except in `packages/db`, `intake`, `ledger`, `llm`, `memo`, `queue` and `translate`, whose setup starts a PostgreSQL container. The packages and applications that touch the database or the engine also have `jest.integration.config.js` or integration specs. Integration tests start a throwaway PostgreSQL 16 container (pinned by digest in `packages/testing/src/images.json`) per run and give each test file its own database, so they need Docker and nothing else. The tests never call the OpenAI API or any host outside the machine: the shared setup fails a test that opens such a connection.

```
pnpm install --frozen-lockfile                   # Node.js 24 (.nvmrc names 24.14.1; pnpm warns there that jsdom wants 24.15 or newer, and installs)
pnpm build                                       # compiles every project
pnpm typecheck                                   # types of every project
pnpm test                                        # tests of every project; db, intake, ledger, llm, memo, queue and translate start a throwaway PostgreSQL 16 container, so Docker must run
pnpm nx run api:test:integration                 # API integration tests (throwaway PostgreSQL 16)
pnpm nx test worker                              # one project, no Docker
pnpm test:tools                                  # tests of the repository tools
```

The engine stand-in has its own contract run: the adapter's contract test runs against the stand-in container, and `services/engine-stand-in/stack.sh` starts the stack with it and checks that it answers under the engine's name. The repository checks are `node tools/gen/all.mjs --check` (generated files are not hand-edited), `node tools/workspace/check.mjs`, `node tools/workspace/cycles.mjs` (the project graph has no cycle), `node tools/adr/check.mjs` and `pnpm check:product`.

## Documents

`DECISIONS.md` has the decisions, the trade-offs and what was cut. `docs/decisions/` holds the fragments it is generated from, `docs/contracts/` the contracts of the routes and the engine, and `docs/research/` the measurements behind the choices.

## Licences

The translation engine and the PDF engine are separate open source projects under AGPL-3.0, run as their own services from images pinned by digest; the source of the PDF engine is attached as a submodule. In this delivery only the translation engine is started; the PDF engine is present as source and is not run.
