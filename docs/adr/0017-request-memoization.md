---
status: accepted
deciders: the project author
date: 2026-12-11
confidence: medium
---

# 0017 Request memoization: exact-match memo of engine requests, no translation memory

## Context and problem statement

The same text can reach the translation engine more than once: a block repeated inside a document, or a job retried after a container kill. Sending it again costs engine time every time. The project has to decide whether to reuse earlier answers and how. The decision recorded in DECISIONS.md is that there is no translation memory; requests to the engine are memoized instead, and the same request to the engine is never sent twice.

### No determinism dependency

Memoization stores what the engine returned and does not rely on determinism for correctness; the memo is correct whether or not the engine is deterministic. In the runs behind ADR 0016 the same image digest, the same model files and the same input gave the same output, on one machine; the memo does not need that to hold.

### Duplicate count wording

The probe's number is a duplicate-block count: the number of blocks that repeat an earlier block of the same document, so how many requests an exact-match memo would have answered inside one document. It is not a measure of the benefit of memoization.

### Benefit measured in

The benefit (a retried job after a container kill finds its finished blocks and pays nothing for them) is measured in the kill-and-restart run of the walking skeleton, ticket DT-047, and not by the probe.

## Decision drivers

- A hit must be provably the engine's answer for that exact request, so that numbers, names and terminology cannot be silently wrong.
- A retry after a container kill should not pay again for blocks that were already finished.
- The mechanism should need no matching rules, no invalidation logic and no maintenance beyond removing unused rows.
- The stored data must hold no account data, no source document and no credentials.
- The memo must survive a restart, because the restart is the case that matters.

## Considered options

- Option 1, exact-match memo of engine requests: the key is a sha-256 over length-prefixed fields (key schema version, engine id, engine image digest and model version, source language, target language, format, a glossary field, and the hash of the core text), stored in the application's database.
- Option 2, translation memory with near-match lookup: a store of translated paragraphs searched for near matches.
- Option 3, no caching: resend every request to the engine.
- Option 4, an in-process cache only: answers kept in the memory of the running process.

## Decision outcome

Chosen option: exact-match memo of engine requests, because a hit is provably the engine's answer for that request, it survives a restart, and it avoids the matching rules, invalidation and maintenance that a store searched for near matches would need.

### Consequences

- Good, the key covers key schema version, engine id, engine image digest and model version, source language, target language, format, a glossary field and the hash of the core text, so two requests whose fields differ never share a key; length prefixes guarantee this.
- Good, the core text is the block text without its leading and trailing whitespace and the whitespace is put back on the result, so a block that differs only at its edges still hits.
- Good, the glossary field holds the glossary identity and version when the request carries a terminology hint and the fixed value `no-hint` otherwise, so a hint never returns an answer made without it.
- Good, because the engine image digest and model version are part of the key, no row expires by age; old rows are removed by last use, using `hit_count` and `last_hit_at`.
- Good, the table lives in the application's database (ADR 0011) and is shared across accounts: the key holds no account data and the value is the engine's output for exactly that text. No account id, job id, source document, hint text or engine credentials is stored.
- Bad, a request that failed, timed out, hit a quota answer or whose answer was refused by a check stores nothing, so those requests are paid again on retry.
- Bad, a block whose text changed by one character misses the memo and goes to the engine again; identical requests arriving together make one engine call, and the memo never calls the engine itself, which leaves the waiting logic to implementation in DT-029.

### Measured rows for the choice

- Q1 exact-match memo: 7 duplicate blocks out of 74 on the two sample documents, so 7 requests an exact memo would have answered inside one document.
- Q2 exact-match memo: 4 of those 7 duplicate blocks are 25 characters or longer, and the duplicates make up 10.7 percent of the characters of the samples.

### Measured rows against the choice

- Q1 exact-match memo: the sample documents were written with ordinary repetition in them, so the 7 of 74 describes the samples and not documents in general.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-047
- D2: exposed (no); ticket: DT-047

## Pros and cons of the options

### Exact-match memo of engine requests

- Good, a hit is provably the engine's answer for that request, because the key covers every field that can change the answer.
- Good, a retried job finds its finished blocks and pays nothing for them, and the memo survives a restart because it lives in the database.
- Bad, it answers only exact repeats, so a block edited by one character is sent to the engine again.
- Bad, it adds a table that grows with use and needs removal of old rows by last use.

### Translation memory with near-match lookup

- Good, it can answer a block that changed slightly, which an exact memo cannot.
- Bad, it needs matching rules, invalidation and maintenance that cost more than sending the text again.
- Bad, a near match returns a text that was not produced for this input, so numbers, names and terminology can be wrong without any check noticing.
- Rejected because: the cost of matching rules, invalidation and maintenance is higher than resending the text, and a near match cannot be shown to be the engine's answer for the request.

### No caching

- Good, nothing to build, store or remove, and no key to get wrong.
- Bad, a retry after a kill pays again, and the engine call count scales with every restart.
- Rejected because: a retry after a kill pays again and the engine call count scales with every restart.

### In-process cache only

- Good, it is fast and needs no table and no change to the database.
- Bad, it is lost on restart, which is the case that matters, and it cannot be shared between processes.
- Rejected because: it is lost on restart, and a retry after a container kill is exactly the case where the answers are needed.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 duplicate-block count on the samples, both documents together | Exact-match memo | 7 duplicate blocks of 74, 67 distinct | memo-duplicates/results.tsv:TOTAL |
| Q1 duplicate-block count on the samples, the runbook | Exact-match memo | runbook 4 duplicate blocks of 54 | memo-duplicates/results.tsv:runbook.md |
| Q1 duplicate-block count on the samples, the transcript | Exact-match memo | transcript 3 duplicate blocks of 20 | memo-duplicates/results.tsv:talk-transcript.txt |
| Q2 duplicate-block count on the sample documents' long blocks | Exact-match memo | 4 of the 7 duplicate blocks are long blocks (column duplicate_blocks_min25 of the output) | memo-duplicates/results.tsv:TOTAL |

## Not tested

- The benefit of the memo for a retried job after a container kill (DT-047).
- The hit rate on real documents and on re-translation after edits.
- The behaviour of the key under glossaries.
- The growth of the database size.
- Concurrency, including identical requests arriving together (DT-029).

## Known differences not measured

- D1: how often exact matches occur in real documents after edits; an exact memo misses a block whose text changed by one character, while a near-match store would answer it with a text that was produced for a different input.
- D2: the storage and invalidation cost of a translation memory, which was judged and not measured.

## Reproduce

The probe splits each sample document into blocks (heading, paragraph, list item, table cell, caption line), normalizes each block the way the key does (Unicode NFC, LF line ends, trimmed, inner whitespace untouched, case-sensitive) and counts blocks that repeat an earlier block of the same document. The probe lives in `tools/probes/memo-duplicates`.

- Command: `tools/probes/memo-duplicates/run.sh` (compares the count with the committed result and exits 1 on a difference; `--update` replaces the committed result)
- Committed result: `tools/probes/memo-duplicates/output/results.tsv`
- Samples: `tools/probes/memo-duplicates/samples`
- Command with a folder argument: `tools/probes/memo-duplicates/run.sh docs/backlog`

## Links

- `0016-translation-engine.md`
- `../research/translation-engines/README.md`
- `../../DECISIONS.md`
- Ticket DT-015
- Ticket DT-029
- Ticket DT-047
