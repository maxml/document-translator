# Decisions

What was chosen, what was cut, and what it costs. The reasoning for each technology is in the ADRs under `docs/adr/`. This file gives the short version and the numbers.

Sections marked "not measured yet" are filled from real runs before submission. A number that was not measured is never written here as if it were.

## Who this is for

People who publish the same YouTube channel in several languages: one video, one channel per language. Their document is the transcript. They paste a video link or upload a file, and get the same document back in the target language, with timestamps kept so the text can go back onto the video.

PDF is supported because the brief requires it and because the same people translate scripts and briefs.

## Trade-offs taken knowingly

### Machine translation does the translating, the LLM improves it

The brief says the content is translated "using an LLM". In this service a deterministic machine translation engine produces the draft, and an LLM stage built on the OpenAI Agents SDK improves it: terminology that must stay consistent across the document, words that depend on context, names that must not be translated.

Reasons: the engine returns the same output for the same input, costs a fraction of a model call, and is fast enough for a 200-page document. Sending the whole document through a chat model would make the cost and the latency scale with length and would make a retry produce a different text. The LLM is spent where a deterministic tool fails.

What this costs: two moving parts in the pipeline, and a result whose base quality depends on the engine for the language pair.

### Our own translation engine, because YouTube's auto-translated captions cannot be relied on

YouTube can serve captions already translated into another language, which looks like a free shortcut for this product. In our probe on 2026-12-10 the request for an auto-translated track was refused with HTTP 429 three times out of three, from a residential address, while the original caption track of the same video downloaded every time. A second tool got an IP block on its first attempt at the same thing. The service therefore fetches only the original track and translates it with an engine it runs itself.

### A YouTube link may not work from a cloud machine

YouTube blocks most addresses that belong to cloud providers, and the maintainers of the transcript tools say there is no fix. Fetching by link was verified from a residential address only. On a cloud VM the link may fail with a "source blocked" error, and the file upload is the path that always works. A channel owner can also authorize access to their own videos through the official YouTube API.

### The user names the source language, detection is the fallback

The upload form and the MCP tool both take an optional source language. When it is given, it is used as is. When it is left empty, the service detects the language and shows what it chose. Detection on its own was the first proposal; it was reordered because a person who knows their document's language should not have to wait for a guess or correct one, and because detection is weakest on the short and mixed-language texts that subtitles often are.

### Memoized requests, no translation memory

The same request to the engine is never sent twice: results are stored under a key built from the text hash, the language pair, the engine and its version. A retried job after a container kill finds its finished blocks there and pays nothing for them.

A store of translated paragraphs that is searched for near matches was rejected. It needs matching rules, invalidation and maintenance that cost more than sending the text again.

### An existing project handles PDF, attached as a submodule

Writing a PDF layout engine is outside what this service is about. An open source project does extraction and writing back, and this repository adds an adapter around it. The cost is a dependency on that project's release rhythm and licence, both recorded in its ADR.

Submodules are used for runtime parts, so the repository must be cloned with:

```
git clone --recurse-submodules <repository url>
```

### Accounts in the first version

The brief does not ask for sign-in. It is here because an upload that is confirmed malicious ends with the file deleted and the sender blocked, and that needs an identity. The MCP server uses the same accounts.

### A personal access token for MCP clients, no OAuth

The MCP specification describes authorization through OAuth 2.1: the server answers 401 with a pointer to its metadata, the client discovers the authorization server, registers itself and runs an authorization code flow with PKCE. This service does not implement that. A user signs in to the web interface, creates a personal access token and puts it into the client's configuration as an `Authorization: Bearer` header on the MCP endpoint.

What the token gives. The server stores only the SHA-256 of the token and shows the plaintext once. Every MCP request passes one guard that looks the token up by hash, compares in constant time and resolves the account; the same guard function serves the web door, so a blocked account is refused on both. A missing, unknown, revoked or expired token and a token of a blocked account get 401. A request with a foreign `Origin` gets 403. Each tool acts as the token's account and sees only that account's jobs.

Why not OAuth. The service has one kind of client, a developer's own editor or agent acting for the developer's own account, and both clients the brief names accept a static header. OAuth would add an authorization server, client registration, consent and token refresh, and none of it changes what a reviewer can do with the service. The cost of the simpler choice is real: a token in a configuration file is a long-lived secret on the user's disk, it has no scopes narrower than the account, and a client that supports only the OAuth flow cannot connect. Expiry, revocation, a per-token rate limit and "last used" in the token list bound the first of these.

The guard was run on NestJS with each of the three HTTP adapters, with the official MCP client: the refusals, the tool list, a tool call with the account's identity and a second account's call behave the same on all three. A live run from an editor configured from the README alone is recorded separately.

With more time: the OAuth flow of the specification next to the token, so that a client can connect without the user handling a secret.

### The interface package, the administrator screen and account settings come before the YouTube link

Everything the brief requires is built first. After that there is not time for all of the rest, so the order of the second group was chosen on purpose. First: the interface package with Storybook running as its own service, the one screen of the administrator application with roles and service health, and the account settings with the plan and its limits. Second: translating from a YouTube link and choosing a glossary.

Why this order. The interface package is needed by the web screens anyway, so it is already on the path, and the administrator screen and the settings are small. The YouTube link is the riskier piece: it depends on an outside service that can refuse a request from a cloud address, and a reviewer would see that refusal as a failure of this service. A file as input always works.

What it costs. If no time is left for the second half, a product meant for people who run YouTube channels ships without the YouTube link and takes subtitle files only. If that happens, the README says so in its limitations and this section is updated with what was left out.

### Files on a Docker volume first

Uploaded and produced files live on a named volume behind a storage interface. Moving to S3-compatible object storage is a driver change. The trigger for moving is a second API instance or a deployment where the host disk is not durable.

### An uncalibrated judge

Translation quality is scored on a golden dataset by an LLM judge from a different model family than the model it scores. The judge is not calibrated against human labels, so its score is a diagnostic for comparing two versions of the pipeline on the same data. It is not an absolute quality grade.

## What was cut or left outside

- Observability stack and deployment pipeline. I already operate an external read-only observability plane and a delivery pipeline with a health-gated blue-green cutover for my other services. Neither is shipped here. This repository exposes what they need (structured logs with a trace id, health endpoints, metrics), and connecting them at production time is configuration.
- Scanned PDFs. A PDF with no text layer is rejected with a specific message. The PDF engine has no OCR, and the one project that visibly translated a scan was dropped to keep one engine and one licence story.
- OAuth for MCP clients. A personal access token is used; see the section above.
- Speech recognition for videos without captions. The service translates captions that exist.
- A hosted fallback translation engine for weak language pairs. The engine runs locally, and a weak pair is reported to the user as weak.
- Linking one's own video through the official YouTube API with the owner's consent. It is the answer to the cloud address problem and needs an application review by YouTube that does not fit the time.
- Changing glossaries beyond the choice between the system glossary and the account's own: adding a term straight into a shared glossary, changing a value in one's own copy that keeps following the original, and approval of additions by an administrator. Described as backlog tickets.
- Paid plans. Limits belong to the account's plan and the settings screen shows them; the button to get more is present and inert. The page behind it and a monthly subscription are backlog tickets.
- The administrator application beyond its first screen. Accounts and roles, jobs, usage and cost, the system glossary and settings are backlog tickets, and they wait for a market study: without it there is no basis for choosing what the usage screen should count.
- A mobile layout. The interface is built for a desktop width.
- A market study of this product: competitors and why the market would care. A backlog ticket.
- Translation by page ranges for PDF. Measured: nearly the same output at twice the time, and a killed run leaves nothing to resume, so a PDF is one unit of recovery and a repeat is made cheap by the memo of engine requests.

This list is updated before submission with anything else that did not fit, with the reason for each. TODO(placeholder): final pass over this list.

## Numbers

Every number below comes from a run whose command and raw output are in the repository. Until the run exists the entry says "not measured yet".

### Cost per document

Not measured yet. TODO(placeholder): model cost per document from the ledger for the three reference documents (a Markdown transcript, a short PDF, a long PDF), with the number of model calls, the tokens, the share of blocks served from the memo, and the command that prints it.

### p95 latency

Not measured yet. TODO(placeholder): p95 of the time from accepted upload to finished job per document type, and p95 of the API routes under an open load model, with the load profile, the machine and the command.

### Translation quality

Not measured yet. TODO(placeholder): the one chosen metric with its number, the dataset size, and what the metric cannot tell.

### What was measured before any product code

These come from the probes under `docs/research/` and are the reasons for several decisions above.

- A worker killed with SIGKILL: the queue hands the same job to another worker 6 seconds later with the test settings, and the ledger ends with one reservation and one settlement.
- A stale worker is not fenced by the queue library on its own. With the guard this project adds, 18 of 18 interleavings end correctly; without it, 5 fail.
- Upload protection: with the framework's stock file interceptor a 500 MiB body is read in full before the refusal, on every HTTP adapter. With this project's checks the refusal comes after 0.1 to 26.4 MiB, slow headers are closed at 5 seconds and a slow body at 20.
- PDF: translating by page ranges took 176.8 s against 89.2 s for the whole file with nearly identical output.
- The machine translation engine returned a nonsense answer on 8 of 572 lines.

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
