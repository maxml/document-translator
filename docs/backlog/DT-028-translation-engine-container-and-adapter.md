---
id: DT-028
title: Run the translation engine as a pinned container behind an adapter
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-001, DT-015, DT-094, DT-095]
owns: [docs/contracts/translation-engine.md, services/translate-engine/**, compose/translate-engine.yml, packages/engine/**, packages/config/src/slices/engine.ts, packages/shared-types/src/errors/engine.ts, packages/shared-types/src/errors/engine.messages.json, docs/decisions/DT-028.md, docs/prompts/DT-028.md]
must_not_touch: [packages/memo/**, packages/units/**]
---
## Goal

The stack translates text with a machine translation engine that runs in its own container, built from a pinned image with its language models already inside, and the rest of the code reaches it through one adapter with a closed set of errors and a fake for tests.

## Context

The translator is a deterministic machine translation engine. The LLM improves the text afterwards and powers chat (DECISIONS.md, "Machine translation does the translating, the LLM improves it"). The engine is LibreTranslate, chosen in ADR 0016 (DT-015) against the other self-hosted and hosted candidates with the runs in `tools/probes/translation-engines/`. Its AGPL-3.0 licence is accepted for this project on one condition that this ticket keeps: it runs unmodified in a separate container.

Two facts from the runs behind ADR 0016 shape this ticket. An image referenced by a moving tag that downloads its models at start is mutable, and its first start took about two minutes and needed the network. So the compose file pins the base image by digest, and our image layer adds the language models at build time with their checksums recorded and verified. The engine then starts without any route to a model host.

The adapter reports `engineVersion` as the image digest plus the model version. The memo key (DT-029) is built from it, so a new engine image can never serve a translation stored under the old one.

The brief lists "a language pair the model handles badly" among the failures to handle. The first line of defence is here: the adapter knows which pairs the engine has and refuses any other pair before a single unit is sent.

The user has a source language field and detection is the fallback (DECISIONS.md, "The user names the source language, detection is the fallback"). The adapter exposes `detect`; who calls it and when is DT-024.

## Acceptance

A1. The system shall reference the engine's base image by digest in `compose/translate-engine.yml` and `services/translate-engine/Dockerfile`, add the language models at build time, and fail the build when a model file's checksum differs from the recorded one. → command: `services/translate-engine/verify.sh` exits 0, and exits non-zero after one byte of the recorded checksum file is changed

A2. When the engine container is started on a network with no route out, the system shall report it healthy, translate a fixture sentence, and its container health check shall call only the container itself. → command: `services/translate-engine/offline-start.sh` exits 0, and `node tools/submodules/compose-check.mjs` exits 0 with `compose/translate-engine.yml` declaring its `healthcheck` and a `health.probe` label with the engine's health address (the grammar of DT-001 A6)

A3. When the adapter is given `{ text, format, source, target, requestId }` with format `text` or `html`, the system shall return `{ text, engineId, engineVersion, billedChars }`, where `engineVersion` carries the image digest and the model version read from the running engine; when the same input is sent repeatedly to the real engine built from the same digest and models the outputs shall be equal in that run; and the package shall export a fake engine that implements the same interface, records every call and can be scripted to fail. → test: packages/engine/src/adapter.int.spec.ts::a translation returns the engine version, and the same digest, models and input gave the same output in this run; and `node tools/docs/contracts.mjs --check` exits 0 with the boundary `translation-engine` present, from this ticket's fragment `docs/contracts/translation-engine.md` (the format of DT-094 A4), whose conformance test is this one

A4. If the engine answers with a network failure, a 5xx or a 429, then the system shall retry once and then fail with `engine_unavailable`, and if the call times out, the request is invalid or the output is unusable, then the system shall fail with that class from the closed error set and make no retry; every call of the adapter shall take an abort signal, and if the signal is raised while a call waits, then the system shall close the request, fail with `aborted` and make no retry. → test: packages/engine/src/errors.spec.ts::each engine failure maps to one class and only unavailable is retried once, and a call against a hung stub ends with aborted within a second of its signal with one request made

A5. If a translation or a job is requested for a source and target pair that is not in the list read from the engine, then the system shall refuse it with `unsupported_language_pair` naming the pair, with zero translate calls made. → test: packages/engine/src/languages.spec.ts::an unsupported pair is refused before any translate call

A6. When `detect` is called with a text sample, the system shall return a language code from the engine's list and a confidence, and for a sample under the minimum length it shall return an explicit undetermined result. → test: packages/engine/src/detect.int.spec.ts::detection returns a listed language with a confidence or undetermined

A7. While the engine is down or slow, the system shall report the adapter's health as down or degraded, probing the engine at most once per 30 seconds however often health is asked. → test: packages/engine/src/health.spec.ts::health is probed at most once per thirty seconds

A8. If the engine's answer fails the response check, because it is the known garbage shape (a list of language names such as `English, Українська, Français..`) or because the source carries numbers, e-mail or web addresses or `{vN}` placeholders and the answer shares none of them, then the system shall return the result `answer_refused` with the reason and no text, so that the caller stores nothing in the memo, keeps the source text and flags the block. → test: packages/engine/src/response-check.int.spec.ts::the three lines the engine answered with a list of language names are refused and an ordinary translation is not

## Test plan

Unit tests run against a local HTTP stub that plays the engine's responses, including 429, 5xx, a hung socket and malformed bodies. Integration tests (`*.int.spec.ts`) start the real engine image built by this ticket; they are tagged so the fast suite skips them and the nightly run includes them.

A8 uses the exact lines of the run in `tools/probes/pdf-engine/`, where the engine answered 8 of 572 requests with a list of language names: `Noam Shazeer{v1}Google Brain noam@google.com`, `Jakob Uszkoreit{v1}Google Research usz@google.com` and `Google Research llion@google.com`. The detector holds no text in another language: it compares an answer with the list of language names read from the engine. The recorded answers sit under `packages/engine/src/fixtures/`, which this ticket lists in `docs/sample-paths/DT-028.json`. The unit test plays the recorded answers from a stub; the integration test sends the three lines to the real engine and asserts that each result is either a translation that keeps the address or `answer_refused`, and that no result is the garbage text. A line with no numbers, addresses or placeholders is never refused by the second rule. The ledger settles such a call with the status `refused`, which is no success, and the caller releases its memo claim (DT-029 A4).

Mutation for A8: drop the rule on shared tokens and keep the exact string; the test goes red on a stub answer that lists the language names in another order.

The equality clause of A3 is worded deliberately. The test proves equality of outputs for the runs it makes. It does not prove the engine is deterministic in general, and no document of this repository claims more than the test name says. Memoization (DT-029) stores what the engine returned and does not rely on this property.

The adapter takes its timeout and retry count as arguments from the composition root, which reads them from the deadlines module (DT-095); this package holds no default duration. A3 is the reader side of `engineVersion` inside this ticket; the memo key test in DT-029 is its consumer.

The offline script in A2 creates a compose network marked internal, starts the engine on it, waits for health and translates through a helper container on the same network. It removes only the containers and the network it created, by the ids it recorded.

Mutation for A1: replace the digest with a tag in the Dockerfile; `verify.sh` goes red because it asserts the `@sha256:` form in both files.

Mutation for A2: remove the baked models so the engine downloads at start; the offline start goes red.

Mutation for A4: retry on timeout as well; the errors test goes red on the call count. Second mutation: ignore the signal; the hung call ends only at its timeout and the abort case goes red on the time.

The signal is the one the worker runtime gives a handler and raises at the handler deadline or when the job is terminal (DT-021 A7, DT-057 A3, A5).

Mutation for A5: skip the pair check; the languages test goes red because a translate call is recorded.

Mutation for A7: remove the health cache; the health test goes red on the probe count.

## Must not

Modify the engine's source code or copy it into this repository. Reference the engine image by tag. Download models at container start. Let the engine container reach the internet at run time. Swallow an engine error and return the source text as if it were a translation. Return an answer that failed the response check as text. Name a second engine or a hosted service in this package (DT-025 adds one in its own package).

## Out of scope

Memoization (DT-029). Units and size limits (DT-023). Calling the engine from a job and the ledger (DT-024). The numbers-and-identifiers check (DT-058). The stand-in container for end-to-end runs (DT-074); the fake exported here is in-process. A hosted fallback engine (DT-025). Quality measurement per language pair (DT-060). Capacity and memory limits of the container, which are set from the load test (DT-061).

## Open questions

- Which language models are baked into the image. Default: English, Ukrainian and German, set by a build argument, with the list and each model's checksum in `services/translate-engine/models.lock`.
- Timeout per engine request. Default: 30 seconds with one retry, held in the deadlines module, whose one start-up check relates it to the memo claim lease, the bridge deadline and the handler deadlines (DT-057 A6).
- Whether the engine's own request cache is switched on. Default: off, so that one cache (DT-029) decides what is sent.
