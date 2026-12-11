---
id: DT-029
title: Memoize engine requests so the same request is never sent twice
status: proposed
priority: P0
size: M
risk: high
epic: EP-02
depends_on: [DT-018, DT-020, DT-021, DT-028]
owns: [packages/memo/**, packages/db/prisma/schema/memo.prisma, packages/db/prisma/migrations/*_memo/**, docs/decisions/DT-029.md, docs/prompts/DT-029.md]
must_not_touch: [packages/engine/**]
---
## Goal

A request that the engine has already answered is answered from the database. A job that is retried after a container kill, or run again after a small edit, sends only the text it has not sent before.

## Context

The brief suggests "translation memory or caching: the same paragraph twice should not cost twice". DECISIONS.md, "Memoized requests, no translation memory": no translation memory is built, because a store of paragraphs searched for near matches costs more to maintain than sending the text again. Requests to the engine are memoized: an exact request gives the stored answer. ADR 0017 records the key design, and ADR 0011 the choice of PostgreSQL for it.

Measured duplicate text inside one document is close to zero, so the benefit is retries, restarts and repeat runs. That benefit is measured in the kill test of the walking skeleton (DT-047).

The key is a sha-256 over length-prefixed fields: key schema version, engine id, engine image digest and model version (from `engineVersion` of DT-028), source language, target language, format, the glossary field, and the hash of the core text. The glossary field is given by the caller and is opaque here: the glossary step (DT-096 A7) passes the glossary's identity and version when the request carries a terminology hint, because only then does the engine's answer depend on the glossary, and the fixed value `no-hint` otherwise. The core text is the block text without its leading and trailing whitespace. The whitespace is split off before the lookup and put back on the result, so two requests that differ only in surrounding whitespace share one row and each gets its own whitespace back.

The memo stores what the engine returned. It is correct whether or not the engine is deterministic.

No row expires by age, because every version that could make a row wrong is part of the key. Old rows are removed by last use.

Identical requests that arrive together make one engine call, and the ledger has to agree with that: every engine call has exactly one `reserved` and one `settled`, and a request served without a call writes no ledger rows (DT-018). Both hold only if the memo never makes the call itself and tells each caller which of the two it is. So the package has three functions. `lookupOrClaim(request)` returns `hit` with the stored text, or `claimed` with a claim and the core text to send. A request that finds another caller's live claim waits: it gets `hit` when the holder stores, or `claimed` when the holder's lease has run out, and then it is the caller. `store(tx, claim, text)` writes the entry and removes the claim; it takes the `FencedTx` of DT-018, so the entry commits together with the caller's `settled` row and result or not at all, and a store under a claim that was taken over is refused. `release(claim)` gives the claim up with nothing stored, after a failure or a refused answer. Every claim has an id of its own, and `store` and `release` act only on the row that still carries that id: a holder whose lease lapsed and whose claim was taken over removes nothing with a late `release`, so the new holder's claim stays and no third caller can claim the key beside it. Taking a claim and releasing it are the two memo writes that do not pass the fenced write, because a caller has to claim before it has anything to commit; the lease, the holder record and the claim id are their guard (listed in DT-057). Only a caller that holds `claimed` reserves and calls the engine. A claim records the queue item and attempt of its holder, so when that item is delivered again at a later attempt, the earlier holder provably no longer holds it and the new delivery takes the claim at once: a unit killed inside its engine call is resent as soon as it comes back, with no wait for the lease. Inside one process identical requests share one promise; across processes the claim is a row with a lease, and no database lock and no transaction is held while the engine call is in flight.

The lease is an argument that the composition root reads from the deadlines module (DT-095), which requires it to be longer than the engine call (the engine timeout with its retry and backoff, 65 seconds as shipped), so a holder that is alive always finishes inside its lease. It is not tied to the queue expiry: a handler that waits on a claim keeps its item through the heartbeat.

## Acceptance

A1. The system shall build the memo key from length-prefixed fields, so that two requests whose fields differ never share a key, including pairs crafted so that their plain concatenation is equal. → test: packages/memo/src/key.spec.ts::crafted field splits with equal concatenation give different keys

A2. When exactly one of engine id, image digest, model version, source language, target language, format, the glossary field or key schema version changes, the system shall treat the request as a miss. → test: packages/memo/src/key.spec.ts::changing any one key field is a miss

A3. When a text has leading or trailing whitespace, the system shall compute the key on the core text, hand only the core text to the caller that holds the claim, and return the result with the original leading and trailing whitespace attached, for texts with inline code at an edge and for whitespace-only differences between two requests. → test: packages/memo/src/whitespace.spec.ts::boundary whitespace is kept out of the key and restored on the result

A4. If the caller releases its claim because the engine call ended in an error, a timeout or a quota answer, or because the answer was refused by a check, or if the transaction passed to `store` rolls back, then the system shall store nothing for that key, and a later request for it shall get `claimed` again. → test: packages/memo/src/store.int.spec.ts::a released claim and a rolled-back store leave no entry

A5. When identical requests arrive at the same time, within one process and from two processes, the system shall answer exactly one of them with `claimed` and every other with `hit` carrying the text that one stored, so that one engine call is made and one caller writes a ledger pair. → test: packages/memo/src/concurrency.int.spec.ts::fifty identical requests across two processes give one claim and forty-nine hits

A6. If the process that holds the claim for a key is killed during its engine call, then the system shall answer one waiting request with `claimed` within the lease plus one polling interval, shall answer the same queue item delivered again at a later attempt with `claimed` at once, without waiting for the lease, and a `store` or a `release` that arrives later under the lapsed claim shall change nothing: the store is refused, the new holder's claim and entry stand, and a third request still waits for the new holder. → test: packages/memo/src/claim-lease.int.spec.ts::a waiter becomes the caller after the holder is killed, the late store is refused and a late release leaves the new holder's claim

A7. When a request is repeated after the process has been restarted, the system shall return the stored text with zero calls recorded by the engine fake, and shall update `hit_count` and `last_hit_at` on the row. → test: packages/memo/src/reader.int.spec.ts::a hit after a restart makes no engine call and counts the hit

A8. When the cleanup command is run with a cut-off date, the system shall delete the rows whose `last_hit_at` is older and keep the rest, and print the number deleted. → test: packages/memo/src/cleanup.int.spec.ts::cleanup removes rows by last use only

## Test plan

Unit tests cover the key. Integration tests run against a real PostgreSQL with the engine fake from DT-028, which records every call. The second process in A5 is a child process whose pid the test recorded at spawn.

The holder in A6 is a child process paused inside the fake's call and then killed by the pid and start time the test recorded. The test also asserts that a claim row left by it does not count as a stored result. A second case pauses the holder past its lease and resumes it: its `store` is refused, and the entry is the new holder's. A third case resumes the paused holder into `release` while the new holder's engine call is still in flight: the claim row still carries the new holder's claim id, a third request waits and gets `hit`, and the engine fake has recorded one call from the new holder and none from the third request.

The tests build the `FencedTx` that `store` takes with the constructor of `packages/queue/testing` (DT-021 A1).

A5 counts the answers by kind and the calls the callers made to the engine fake: one `claimed`, forty-nine `hit`, one call.

A7 is the reader test for `translation_memo` as a durable record: it writes through the memo function, closes the pool, opens a new one and reads through the same function a job uses.

A2 is a table test with one row per key field. The glossary field row is the consumer the glossary ticket (DT-096 A7) relies on: two values of the field are two keys, and equal values are one, and the digest and model version rows are the consumers of `engineVersion` from DT-028.

This package does not call the engine. The translation stage (DT-024) and the PDF bridge (DT-038) call the adapter's translate only while they hold a claim; DT-024 carries the architecture test for that.

Mutation for A1: join the fields with a plain separator and no length prefix; the crafted split test goes red.

Mutation for A2: leave the model version out of the key; the table test goes red on that row.

Mutation for A3: compute the key on the untrimmed text; the whitespace test goes red on the shared-row case.

Mutation for A4: write the entry on a connection of its own inside `store`; the store test goes red on the rolled-back case.

Mutation for A5: answer a waiter with `claimed` as soon as it finds a live claim; the concurrency test goes red with more than one claim and more than one engine call.

Mutation for A6: write the claim with no lease; the waiter test goes red on its deadline. Second mutation: let `store` ignore who holds the claim; the late store case goes red with the entry overwritten. Third mutation: let `release` delete the claim by key; the late release case goes red with a second claim and a second engine call for one key.

Mutation for A7: return the stored text without updating the row; the reader test goes red on `hit_count`.

## Must not

Match on anything other than the exact key: no fuzzy lookup, no normalisation of the inner text beyond what ADR 0017 lists. Store an error, a timeout, a quota answer or a result the caller rejected. Hold a database lock or transaction open while the engine call is in flight. Write a claim that has no lease, or let a request wait for a claim without a deadline. Call the engine from this package. Store an entry outside the caller's `FencedTx`. Compare the lease with another duration here, or give it a default here. Change the text the engine returned, apart from re-attaching the whitespace that was split off.

## Out of scope

The engine adapter (DT-028). The engine call itself, the ledger entries around it and the checks that decide whether an answer is stored or the claim released (DT-024, DT-028, DT-058). The glossary and what it puts into the key (DT-096). Memoization of model calls, which the ledger covers (DT-022).

## Open questions

- Whether the core text is normalised before hashing. Default: Unicode NFC and line endings to LF, inner whitespace untouched, as ADR 0017 states; the normalised form is used for the key only and the original core text is what the engine receives.
- Whether the memo is shared across accounts. Default: yes, because the key holds no account data and the value is the engine's output for public inputs of that exact text; the row stores no account id and no job id.
- Length of the claim lease. Default: 75 s in the deadlines module, which is the engine timeout of 30 s with its one retry plus a margin; a longer engine timeout is answered by a longer lease, and the one start-up check keeps the two consistent.
- When cleanup runs. Default: a manual command in the first version, listed in the runbook (DT-063).
