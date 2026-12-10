---
id: DT-026
title: Enforce a user glossary before and after the engine
status: proposed
priority: P1
size: M
risk: high
epic: EP-04
depends_on: [DT-024, DT-038, DT-040, DT-042]
owns: [packages/glossary/**, packages/db/src/schema/glossary.*, packages/db/migrations/glossary/**, apps/api/src/glossary/**, packages/intake/src/request-fields/glossary.ts, packages/shared-types/src/errors/glossary.ts, packages/shared-types/src/errors/glossary.messages.json, docs/decisions/DT-026.md, docs/prompts/DT-026.md]
must_not_touch: [packages/engine/**]
---
## Goal

A user gives the service a table of their correct terms: channel name, product names, recurring words. The translation keeps those terms, and the user sees exactly which words were replaced.

## Context

The brief lists "Glossary / terminology enforcement (brand names, model names, units)" among the ideas. For people who run one channel in several languages it is the difference between a usable transcript and one where the channel's own name is translated as a common word.

The rules of the glossary are fixed requirements of this project, in full. It is a table of the user's correct terms. Terms are given as a list or as a file, one term per line, with `#` starting a comment. The engine gets a hint where it supports one. After the engine a conservative post-correction runs: only whole words of 4 characters or more; an exact match ignoring case, or a near typo of exactly one single-word term (difflib similarity, threshold 0.7); an ambiguous match is left alone; phrases are left alone; and the list of replacements, "was, became", is returned.

DECISIONS.md, "Memoized requests, no translation memory": requests to the engine are memoized, so the glossary version is part of the memo key (DT-029). Both doors take the same input, so the glossary is a field of the intake request: this ticket adds it through the request-fields extension point of DT-045 (`packages/intake/src/request-fields/glossary.ts`), and it reaches the REST route and the MCP start tool from there. The MCP door keeps its three tools; no glossary tool is added.

The post-correction is a post-engine step of DT-024, registered through `packages/glossary/src/post-engine-step.ts` with an order before the improvement stage. The PDF bridge (DT-038) passes bridged strings through the same steps, so a glossary applies to a PDF job the same way.

The similarity measure in the requirement is the ratio of Python's difflib. This service runs on Node, so the same ratio is implemented here and pinned by a table of pairs with expected values.

## Acceptance

A1. When a glossary is supplied as a list or as a file, the system shall parse one term per line, ignore blank lines and text after `#`, refuse a file that is not valid UTF-8 or is over the size limit with a specific code, and store the table with a version that changes whenever its content changes. → test: packages/glossary/src/parse.spec.ts::lines, comments and a changed term give the expected terms and a new version

A2. Where the engine adapter reports that it supports a terminology hint, the system shall pass the glossary terms with the request, and where it does not, the system shall send the request unchanged. → test: packages/glossary/src/hint.spec.ts::the hint is sent only to an engine that declares support

A3. When the engine has returned a block of a Markdown or subtitle job or a bridged string of a PDF job, the system shall, in its post-engine step, replace a word with a glossary term only if the word is a whole word of at least 4 characters and either equals a term ignoring case or is a near typo, at similarity 0.7 or above, of exactly one single-word term, and a string sent through the PDF bridge of DT-038 with a glossary on its job shall come back with the term enforced and be named in the job's replacements list. → test: packages/glossary/src/correct.spec.ts::exact and single near matches of whole words are replaced, and packages/glossary/src/bridge.int.spec.ts::a glossary term is enforced in a string that went through the PDF bridge and is listed

A4. If a word is near two or more terms, is shorter than 4 characters, is part of a longer word, or the term is a phrase, then the system shall leave the text unchanged. → test: packages/glossary/src/correct.spec.ts::ambiguous, short, embedded and phrase cases are left alone

A5. When post-correction has run, the system shall return the list of replacements as pairs of the word that was and the word it became with the block id, store it with the job, and show it in the status resource read through the intake package. → test: apps/api/src/glossary/replacements.int.spec.ts::the status of a finished job lists every replacement and the list survives a restart

A6. When the glossary of a request differs from an earlier request for the same text, the system shall miss the memo and call the engine, and a corrected block shall pass the invariant check before it is accepted. → test: packages/glossary/src/memo-version.int.spec.ts::a changed glossary is a memo miss and a correction that breaks an identifier is not applied

A7. The system shall accept the glossary as a field of the intake request on both doors, as an inline term list or a reference to a saved table of the same account, with the MCP tool list unchanged at three tools, and a reference to another account's table shall be answered as not found. → test: apps/api/src/glossary/doors.int.spec.ts::rest and the mcp start tool give the same replacements for the same request, the tool list has three tools and a foreign table is not found

A8. The system shall compute similarity with one function whose results equal the reference ratio for a fixed table of word pairs to three decimal places. → test: packages/glossary/src/similarity.spec.ts::the ratio matches the reference table

## Test plan

A3 and A4 are table-driven: one row per rule of the requirement, with the ambiguous case, the phrase case, the 3-character case, the embedded-word case, case differences and Cyrillic terms. A3 also runs the step on a string shaped like a bridged PDF string, with placeholders in it, and asserts that the placeholders are untouched. A5 to A7 run against PostgreSQL with the engine fake; A7 calls the REST route and the MCP start tool with the same request and compares the stored replacements.

The saved glossary table and the replacements list are durable records. A5 is the reader test for the replacements, A7 for a saved table selected by reference, and the memo key test of DT-029 reads the version written in A1.

Mutation for A3: lower the threshold to 0.5; the near-match table goes red on a pair that must stay unchanged.

Mutation for A4: on two near terms pick the closer one; the ambiguous case goes red.

Mutation for A6: leave the glossary version out of the key passed to the memo; the memo test goes red on the engine fake's call count.

Mutation for A7: drop the account filter on the table lookup; the foreign table case goes red.

## Must not

Replace inside code spans, URLs or identifiers. Replace a phrase or part of a word. Apply a replacement that the invariant check rejects. Send glossary terms to the language model as instructions outside the `lookup_glossary` tool of DT-080.

## Out of scope

The glossary screen in the web interface (DT-048). Automatic extraction of terms from a document. Per-term target forms for each grammatical case. The engine adapter's own hint support (DT-028 declares it; DT-025 may add an engine that has it).

## Open questions

- Saved glossaries per account or per request only. Default: saved per account and selectable per job, with an inline list also accepted.
- Whether a glossary holds one form per term or a source and target pair per language. Default: one correct form per term, as the requirement states; a term is matched in the output language.
- The threshold applies to Latin and Cyrillic words alike. Default: yes, with Cyrillic rows in the tables; a script-specific threshold is a later change if the tables show false matches.
- Maximum table size. Default: 2000 terms and 256 KiB, refused above that with a specific code.
