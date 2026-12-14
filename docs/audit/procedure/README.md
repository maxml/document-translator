# The brief's test procedure, run on a fresh clone

Run on 2026-12-14 on a clone of `main` made in an empty directory with the README's command, `.env.example` copied to `.env` with no edit, on the machine of the README's footprint line (12 cores, 31 GB). The README's commands were typed by hand and their answers recorded below; `run.sh` of DT-098 was not written.

| Step of the brief | What was done | Result |
|---|---|---|
| 1. Fresh clone, `docker compose up --build` | `cp .env.example .env`, `docker compose up --build --wait` | Started, all seven services healthy, in 7 min 27 s |
| 2. Upload a PDF, get a translated PDF | `pnpm acceptance` (README, "Check it yourself"): `short.pdf` and `guide.md`, English to Ukrainian | Both succeeded: the PDF in 39 s with the page count of the input (3), every number kept, 6 strings flagged as low confidence and listed; the Markdown in 5 s with its structure kept |
| 3. The MCP server from the README alone | On a fresh clone of `main` at `34e7615`: the token steps of the README, verification step 1 with `curl`, then Claude Code 2.1.347 with only the README's `.mcp.json` (`--strict-mcp-config`) asked "Use document-translator to translate notes.md from English to Ukrainian" | Step 1 listed the three tools, a wrong token answered 401 with `WWW-Authenticate: Bearer`; Claude Code called `translate_document` and `get_translation` and wrote the translated file, in 3 turns |
| 4. Restart in the middle of a translation | `docker compose kill` of the whole stack while `short.pdf` was translating, then `docker compose up -d --wait` | The job succeeded 94 s later, one job, one three-page PDF, no duplicate |
| 5. A corrupt file, a huge file, an unsupported type | `curl` to `POST /jobs` | 422 `pdf_corrupt`, 413 `upload_too_large` (300 MB), 415 `unsupported_type` (`.exe`), 400 `empty_file`; each with a next step, no job created |
| 6. The features the README describes | Same key twice; same key with another file; no key; no source language; same language; unsupported language | Same job; 409 `idempotency_conflict`; 400 `idempotency_key_required`; 400 `source_language_required`; 422 `same_language`; 422 `unsupported_language` |
| 6. The web interface and the administrator application | Sign in on :3000, translate, download; sign in on :3100 as the first administrator and as an ordinary account | Web works; the administrator signs in (200) and sees the health of the service, an ordinary account is refused with 403 `admin_role_required`, sign out leaves 401 |
| Before submitting: the test suite | `pnpm install`, `pnpm test` | See below |

## The test suite

`pnpm test` on the fresh clone, after the fixes listed below, while the machine ran other projects' suites (load average 20 to 28 on 12 cores): 47 Nx tasks, 42 succeeded, 5 failed, in 12 min 55 s. Every failure was a time limit: the matching budget of `accepted-translation` (1396 ms against 800), the 50 ms bound of a logger regex (58 ms), the 300 ms call budget in the engine error specs, and one polling test of the web suite (a different one in each run). The workspace guard of `testing` then reported the failed run. Run again one project at a time, `testing`, `accepted-translation` and `logger` passed; the engine error spec passed 8 of 8 three times when run alone; the web suite passed 306 of 307 with a different polling test failing in each of three runs, and each of those passed alone. No failure was outside a time limit. Run again on a fresh clone of `main` at `34e7615` the same evening, with the load of other projects at 35 to 47: 45 of 47 tasks passed (from the Nx cache of the earlier runs on the same inputs), and `engine` and `web` failed on time limits again (10 of 171 and 9 of 307 tests). No idle machine was available that day.

## What a reviewer sees after a translation

The result page and `GET /jobs/:id` show how many strings the automatic check flagged as low confidence and list the ones that stayed in the source language. Without `OPENAI_API_KEY` in `.env` (the default of `.env.example`), no model call is made: the page says that the flagged parts were not sent to the language model and why (`provider_not_configured`), and `improved_blocks` is 0. With a key, the flagged parts are sent to the model and the count of improved blocks is shown.

## Found while running it, and fixed

- `pnpm test` on a fresh clone failed the API suite: its entry point imports workspace packages that resolve to `dist`, which no step had built. The `test` target now depends on `^build`, as `typecheck` does.
- A test of the screen prototype reached a running stack: a multipart upload MSW holds open is written to the network by undici. The upload in flight is now held inside the test.
- The acceptance check counted `100 000`, the Ukrainian way of writing `100,000`, as a lost number.
- The administrator application was a placeholder page with no sign in.

## Found and not fixed

- With `FIRST_ADMIN_EMAIL` and `FIRST_ADMIN_PASSWORD` set in `.env`, 34 API unit tests fail: Nx loads `.env` into the test environment and the first-administrator bootstrap runs against a test double that lacks it. Run `pnpm test` with both left empty.
- Timing tests (the matching budget of `accepted-translation`, the memo concurrency test, the engine health probe, the job progress view) fail when the machine is loaded by other work, and pass when run again on a quieter machine.
- The engine translates "jobs" in the sample as "робочих місць" (workplaces).
