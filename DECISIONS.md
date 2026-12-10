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

### Files on a Docker volume first

Uploaded and produced files live on a named volume behind a storage interface. Moving to S3-compatible object storage is a driver change. The trigger for moving is a second API instance or a deployment where the host disk is not durable.

### An uncalibrated judge

Translation quality is scored on a golden dataset by an LLM judge from a different model family than the model it scores. The judge is not calibrated against human labels, so its score is a diagnostic for comparing two versions of the pipeline on the same data. It is not an absolute quality grade.

## What was cut or left outside

- Observability stack and deployment pipeline. I already operate an external read-only observability plane and a delivery pipeline with a health-gated blue-green cutover for my other services. Neither is shipped here. This repository exposes what they need (structured logs with a trace id, health endpoints, metrics), and connecting them at production time is configuration.
- The full list of cuts is settled after the research packages report what each item costs. It is written here before submission, with the reason for each.

## Numbers

### Cost per document

Not measured yet.

### p95 latency

Not measured yet.

### Translation quality

Not measured yet.

## With three more weeks

Written before submission.
