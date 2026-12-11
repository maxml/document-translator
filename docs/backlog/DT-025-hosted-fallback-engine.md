---
id: DT-025
title: Add a hosted fallback translation engine behind the same adapter (deferred)
status: proposed
priority: P3
size: S
risk: high
epic: EP-04
depends_on: [DT-028]
owns: [packages/engine-hosted/**, docs/evidence/hosted-engine/**, docs/decisions/DT-025.md, docs/prompts/DT-025.md]
must_not_touch: [services/translate-engine/**, packages/engine/**]
---
## Goal

Deferred: not scheduled before submission. A hosted machine translation service can stand in for the self-hosted engine when that engine is down or lacks a language pair, and it does so only on a deployment that has switched it on knowingly.

## Context

This project requires the hosted fallback engine (Azure Translator or DeepL) to be a ticket of its own, separate from the self-hosted engine; this is that ticket. DECISIONS.md, "Machine translation does the translating, the LLM improves it": the translator is a deterministic machine translation engine, and a hosted engine of the same kind fits behind the same adapter contract as the self-hosted one (DT-028).

Two things make this more than a second adapter. First, a hosted engine sends the user's document text to a third party, which the default stack does not do for translation. Second, neither candidate has been run by this project: both need an account, and the behaviour at quota exhaustion is known only from documentation. Until a run with a real account exists, ADR 0016 and the README call the hosted engine a candidate and make no claim that the fallback was tested.

The engine id and version are part of the memo key (DT-029), so a text translated by the hosted engine is stored apart from the self-hosted result.

## Acceptance

A1. While the explicit enable setting is off, or the key is missing, the system shall send no request to the hosted engine, the adapter shall answer `ProviderNotConfigured`, and a key present without the setting shall leave the fallback off; only both together turn it on. → test: packages/engine-hosted/src/enable.spec.ts::key alone and setting alone send nothing and both together enable the adapter

A2. Where the fallback is on, when the primary engine answers `engine_unavailable` after its retry or `unsupported_language_pair`, the system shall translate the unit with the hosted engine through the same adapter contract, record the engine id in the ledger and the memo key, and if the hosted engine answers that its quota is exhausted then the system shall fail the unit with `provider_quota` after exactly one request. → test: packages/engine-hosted/src/fallback.int.spec.ts::fallback is used on unavailable, recorded under its own engine id, and a quota answer is sent once

A3. The system shall list in the README every external data flow (the language model for improvement and chat, and the hosted engine where enabled, with what text is sent), and shall call the hosted engine a candidate in ADR 0016 until `docs/evidence/hosted-engine/run.json` holds a recorded run with a real account. → command: `pnpm nx run engine-hosted:docs-check` exits 0 when the README section "External data flows" names both flows and the ADR wording matches the presence of the run file

## Test plan

A1 and A2 run on a fake of the hosted service that records every request; no test calls a real hosted service. The recorded run named in A3 is made by hand with a real account and the spend switch, on the same passages that were used to choose the primary engine, and includes one request made after quota exhaustion if the account allows it.

Mutation for A1: enable the adapter when only the key is present; the enable test goes red on the recorded request.

Mutation for A2: route the quota answer into the retry layer; the fallback test goes red on the request count.

Mutation for A2, memo: reuse the primary engine id for hosted results; the fallback test goes red on the memo key.

## Must not

Turn the fallback on by default or by the presence of a key alone. Send text to a hosted engine for a job whose deployment has not enabled it. Describe the fallback as tested before the recorded run exists. Retry a quota answer.

## Out of scope

Choosing between the two candidates (the recorded run decides). Per-account consent in the web interface. Automatic return to the primary engine within a job after it recovers.

## Open questions

- When this ticket is scheduled. Default: after submission, because it needs an account with a hosted service and the brief is met without it; an engine outage or a missing language pair seen in the load or quality runs would bring it forward.
- Which hosted service. Default: the one whose free tier can be opened for this project; the adapter contract is the same for both.
- A3 reads two files this ticket does not own: the README section and the wording of ADR 0016. Default: this ticket only checks them; the lines themselves are written by their owning tickets (DT-070 and DT-015), and a change to them after submission goes through those files' owners.
- Whether fallback applies per unit or per job. Default: per unit, so one engine outage does not fail a long document; the output note names how many units used the hosted engine.
