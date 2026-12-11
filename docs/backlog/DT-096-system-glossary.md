---
id: DT-096
title: Run every translation with the system glossary
status: proposed
priority: P0
size: M
risk: high
epic: EP-04
depends_on: [DT-020, DT-024, DT-029, DT-038, DT-040, DT-045, DT-080]
owns: [packages/glossary/**, packages/db/prisma/schema/glossary.prisma, packages/db/prisma/migrations/*_glossary/**, packages/intake/src/request-fields/glossary.ts, apps/api/src/system-glossary/**, apps/worker/src/glossary/**, tools/e2e/glossary/**, tools/gen/barrels.config.glossary.json, packages/shared-types/src/errors/glossary.ts, packages/shared-types/src/errors/glossary.messages.json, docs/decisions/DT-096.md, docs/prompts/DT-096.md]
must_not_touch: [packages/engine/**, packages/memo/**]
---
## Goal

No translation runs without a glossary. The service ships a system glossary, every job runs with it unless a later ticket lets the user choose their own, and the user sees exactly which words it replaced.

## Context

The brief lists "Glossary / terminology enforcement (brand names, model names, units)" among the ideas. For people who run one channel in several languages it is the difference between a usable transcript and one where the channel's own name is translated as a common word.

This project requires that a translation always has somebody's glossary: the system glossary, which the service ships and which is the default, or the account's own. Glossaries are not split by topic, there is no list of named glossaries, and there is no option to translate without one. This ticket is the part of that rule that must be true in the version that ships: the system glossary exists, is loaded, and is applied to every job on every path. The account's own glossary and the choice between the two are DT-026, which comes later in the order of work and may be cut; with it cut, every translation still runs with the system glossary.

What a term is. A glossary file has one term per line, and `#` starts a comment. A line has one of two forms:

- `form`: the correct form of a word, as it must appear in the translation.
- `source = form`: the word as it appears in the source text, and the correct form for it in the translation.

The key of a term is the source when the line gives one, and otherwise the form itself, compared ignoring case. The value of a term is its form. A glossary holds a key once; a file with the same key twice is refused with the line numbers. Adding a term means a new key, and changing a value means the same key with another form (the distinction DT-084 builds on).

The rules of matching are fixed requirements of this project, in full. After the engine a conservative post-correction runs on the translated text, and it matches forms only and no source, by these rules: only whole words of 4 characters or more; an exact match ignoring case, or a near typo of exactly one single-word form (difflib similarity, threshold 0.7); an ambiguous match is left alone; phrases are left alone; and the list of replacements, "was, became", is returned. The engine gets a hint where it supports one, and a hint is made only of the lines that have a source, since a terminology hint is a pair; a line with a form alone takes part in the post-correction only.

The system glossary has content and a place. Its terms are seed data in this repository, `packages/glossary/seed/system.txt`, in the line format above, and `packages/glossary/seed/load.mjs` loads the file into the glossary tables as the system glossary, with a version computed from its content. The loader is run by the seed slot of the migration step (DT-020 A1) after the migrations, as `migrator`, and a second run with an unchanged file changes nothing. This ticket writes the first content: the names, model names and units the audience of this service meets (DECISIONS.md, "Who this is for"). The system glossary changes only by a commit to that file; no route of the product writes to it.

A glossary that holds nothing would satisfy every sentence above and change no translation. The seed therefore holds at least 20 terms, at least 5 of them with a source, and the loader refuses a seed below either number. One committed sample, `packages/glossary/samples/terms.md`, holds at least three of the seed's forms written the way an engine or an author gets them wrong, and a run of that sample through the real engine container must end with at least one replacement (A6). The procedure of DT-098 A2 uses the same sample and asserts the same on the shipped product.

Both doors take the same input, so which glossary a job runs with is a field of the intake request. This ticket adds the field through the request-fields extension point of DT-045 (`packages/intake/src/request-fields/glossary.ts`) and is the only owner of that file. The field takes its accepted values from a registry, one file per value under `packages/glossary/src/field-values/`, discovered by a generated barrel. This ticket ships one value, `system`, which is also the default. Every value without a file is refused, among them `none`. DT-026 adds the file `own.ts` there and edits no file of this ticket. The field reaches the REST route and the MCP start tool through the request schema, and the MCP door keeps its three tools.

What a client reads. The status resource of DT-040 has a fixed set of fields and no extension point, so this ticket serves what it stores through two routes of its own API module, `apps/api/src/system-glossary/`, registered through the generated barrel: `GET /glossary/system` returns the terms and the version of the current system glossary to any signed-in account, and `GET /jobs/:id/glossary` returns, to the job's account only, the glossary and the version the job was accepted with and the list of replacements. The result screen (DT-041 A4) and the glossary screen (DT-097) read them. The same module holds `startup.ts`, and `apps/worker/src/glossary/startup.ts` is its counterpart in the worker: the two start-up hooks (convention of DT-007) that refuse to accept work without a system glossary version.

A version of a glossary is never edited: a change stores a new version, and a job records the glossary and the version it was accepted with, so a new seed loaded while a job runs does not change that job.

The post-correction is a post-engine step of DT-024, registered through `packages/glossary/src/post-engine-step.ts` with an order before the improvement stage, so the agent starts from corrected text. The PDF bridge (DT-038) passes bridged strings through the same steps, so the glossary applies to a PDF job the same way.

The improvement stage comes after the correction and could undo it: an edit the agent proposes replaces the block's text, and with it a form the correction had put there. The order is therefore correction, improvement, correction. This ticket provides the glossary port that DT-080 declares (`packages/improve/src/glossary-port.ts`, a registry with one slot and no implementation of its own). Its `lookup` answers the agent's `lookup_glossary` tool with the forms of the glossary and version the job was accepted with. Its `correct(tx, jobId, text)` is the same correction function, which DT-080 A3 runs on every proposed edit before the edit is checked and accepted, so the last thing that touches a block's text is the glossary. It takes the caller's `FencedTx`, writes nothing and returns the text with its replacements, which DT-080 stores in its own fenced write, so the replacements of that second pass join the job's list inside the fence. The worker's start-up hook of this ticket refuses to start when the improvement stage is registered and the port has no provider.

The memo and the glossary. The memo stores what the engine answered, and the post-correction runs after the memo on every path, so the correction never depends on a memoized result. The engine's answer depends on the glossary only when a hint was sent. The memo key of DT-029 therefore carries a glossary field that this ticket fills through the fields a post-engine step contributes to the engine request (DT-024): the glossary's identity and version when the request carries a hint, and the fixed value `no-hint` when it does not. With an engine that takes no hint, a new version of the system glossary costs no memo miss.

The similarity measure in the requirement is the ratio of Python's difflib. This service runs on Node, so the same ratio is implemented here and pinned by a table of pairs with expected values.

## Acceptance

A1. When a glossary file is parsed, the system shall read one term per line as `form` or as `source = form`, ignore blank lines and text after `#`, take as the key the source when given and otherwise the form, and refuse with a specific code and the line numbers a file that is not valid UTF-8, is over the size limit, holds a line with an empty side, or holds one key twice ignoring case. → test: packages/glossary/src/parse.spec.ts::both line forms, comments and blank lines give the expected keys and forms, and each kind of bad file is refused with its lines named

A2. When the migration step has run on an empty database, the system shall hold the system glossary with the terms of `packages/glossary/seed/system.txt` and a version derived from that content, loaded by `packages/glossary/seed/load.mjs` through the seed slot; the shipped seed shall hold at least 20 terms, at least 5 of them with a source, and the loader shall fail the step for a seed below either number; a second run with the same file shall change nothing, a changed file shall give a new version on the next run, and the API and the worker shall refuse to accept work, through this ticket's two start-up hooks, while no system glossary version exists. → test: packages/glossary/src/system.int.spec.ts::the shipped seed file becomes the system glossary with a content version through the migration step and holds the stated numbers of terms, an empty seed and a seed of 19 terms fail the step, an unchanged file is a no-op, a changed file is a new version, and each of the two hooks throws without a version

A3. The system shall accept the glossary field of the intake request on both doors with the value `system`, use `system` when the field is absent, refuse any value that has no file in the registry of values (among them `none`, a glossary name and an inline term list) with a specific code, accept a value whose file is added to the registry with no edit to the field file, and record on every job the glossary and the version it was accepted with, with the MCP tool list unchanged at three tools. → test: packages/glossary/src/field.int.spec.ts::a job submitted through the intake function with no field and with system records the current system version, every other value is refused by code before a job exists, a fixture value file added in a temporary copy is accepted after the generator runs with the field file unchanged, and the request schema both doors derive their input from carries the field

A4. When the engine has returned a block of a Markdown or subtitle job or a bridged string of a PDF job, the system shall, in its post-engine step, replace a word with a form of the job's glossary only if the word is a whole word of at least 4 characters and either equals a form ignoring case or is a near typo, at similarity 0.7 or above, of exactly one single-word form; it shall never match a source; and where the engine adapter reports that it supports a terminology hint the lines that have a source shall also be passed with the request as pairs, and where it does not the request shall be sent unchanged. → test: packages/glossary/src/correct.spec.ts::exact and single near matches of whole words are replaced and a word equal to a source is left alone, packages/glossary/src/bridge.int.spec.ts::a glossary form is enforced in a string that went through the PDF bridge and is listed, and packages/glossary/src/hint.spec.ts::the hint holds only the pairs and is sent only to an engine that declares support

A5. If a word is near two or more forms, is shorter than 4 characters, is part of a longer word, or the form is a phrase, then the system shall leave the text unchanged, and the system shall compute similarity with one function whose results equal the reference ratio for a fixed table of word pairs to three decimal places. → test: packages/glossary/src/correct.spec.ts::ambiguous, short, embedded and phrase cases are left alone, and packages/glossary/src/similarity.spec.ts::the ratio matches the reference table

A6. When post-correction has run, the system shall return the list of replacements as pairs of the word that was and the word it became with the block id, and store it with the job together with which glossary and version produced it; `GET /jobs/:id/glossary` shall return the glossary, the version and every replacement to the job's account and answer another account with 404, `GET /glossary/system` shall return the terms and the version of the current system glossary to a signed-in account and 401 to anyone else, and for the committed sample `packages/glossary/samples/terms.md` translated by the real engine container the list shall hold at least one replacement. → test: apps/api/src/system-glossary/routes.int.spec.ts::the job route of a finished job names its glossary and version and lists every replacement after an API restart, another account gets 404, and the system route returns the seed's terms and version; and command: `tools/e2e/glossary/sample.sh` exits 0 after a job for the sample on the composed stack ends `succeeded` and its job route lists at least one replacement whose form is in the seed

A7. When a request carries a hint, the system shall pass the glossary's identity and version to the memo key, so that another glossary or another version is a miss; when it carries none, the system shall pass `no-hint`, so that a new version of the glossary is a hit for the same text; and a corrected block shall pass the invariant check before it is accepted. → test: packages/glossary/src/memo-key.int.spec.ts::with a hinting engine fake another version is a miss, with an engine fake that takes no hint a new version is a hit and the corrected output still follows the new version, and a correction that breaks an identifier is not applied

A8. When the improvement stage of DT-080 runs for a job, the system shall provide its glossary port: `lookup_glossary` shall answer with the forms of the glossary and the version the job was accepted with; an edit the agent proposes shall be corrected by the rules of A4 and A5 before it is checked and accepted, so that a form the first correction placed and the agent rewrote is back in the stored text, with the replacements of that pass added to the job's list; and if the improvement stage is registered and the port has no provider, then the worker shall refuse to start and name the port. → test: packages/glossary/src/improve-port.int.spec.ts::a scripted agent that asks for a term gets the form of the job's version after a newer seed was loaded, a scripted agent whose edit undoes a corrected form leaves a block whose stored text carries the form and whose replacement is listed, and the worker hook throws with the provider removed

## Test plan

Tests run on Jest (ADR 0014). A4 and A5 are table-driven: one row per rule of the requirement, with the ambiguous case, the phrase case, the 3-character case, the embedded-word case, case differences, a source that must not match, and Cyrillic forms. A4 also runs the step on a string shaped like a bridged PDF string, with placeholders in it, and asserts that the placeholders are untouched. A2, A3, A6, A7 and A8 run against PostgreSQL with the engine fake; the sample command of A6 alone uses the real engine container, because whether the shipped glossary changes a real translation is a fact about that engine's output. That command runs on the composed stack, in the nightly run and in the procedure of DT-098 A2; it needs no network, since the engine image carries its language models (DT-028 A1). A red sample after this ticket has landed is a finding of DT-098 and goes back as a ticket.

A8 uses the fake provider of DT-022 with a scripted agent. Its second case is the one that pins the order: the engine fake returns a wrong form, the first correction fixes it, the scripted agent proposes an edit that writes the wrong form again, and the stored block must carry the glossary's form.

A2 runs the real migration step of DT-020 against an empty database, so the loader is exercised the way compose runs it and no test inserts the system glossary by hand.

The glossary versions, the glossary recorded on a job and the replacements list are durable records. A6 is the reader test for the replacements and for the job's glossary and version, through the route a client calls, A2 for the seed file, and A7 reads the version through the memo key.

Mutation for A1: let a later line with the same key win; the duplicate-key case goes red.

Mutation for A2: insert the system glossary in a migration file and remove the loader; the changed-file case goes red, because a new seed gives no new version. Second mutation: remove the minimum from the loader; the empty-seed case goes red, because the step passes with a glossary of no terms.

Mutation for A6: let the job route read the current system version in place of the version stored with the job; the test goes red after a newer seed is loaded. Second mutation: empty the sample of seed forms; the sample command goes red with no replacement.

Mutation for A8: register the port's `correct` as the identity; the undo case goes red, with the agent's wrong form in the stored text. Second mutation: let `lookup` read the newest system version; the first case goes red on the form of the newer seed.

Mutation for A3: treat an unknown value of the field as `system`; the field test goes red on `none`, which must be refused and is silently accepted.

Mutation for A4: lower the threshold to 0.5; the near-match table goes red on a pair that must stay unchanged. Second mutation: match sources as well as forms; red on the source case.

Mutation for A5: on two near forms pick the closer one; the ambiguous case goes red.

Mutation for A7: always pass the identity and version; the no-hint case goes red on the engine fake's call count after a new version.

## Must not

Replace inside code spans, URLs or identifiers. Replace a phrase or part of a word. Apply a replacement that the invariant check rejects. Send glossary terms to the language model as instructions outside the `lookup_glossary` tool of DT-080. Run a job with no glossary. Ship an empty seed. Let an accepted edit of the improvement stage be stored without the second correction. Edit the status resource of DT-040 or a file of the intake package other than the one field file. Offer glossaries by topic or a list of named glossaries. Write to the system glossary from any route.

## Out of scope

The account's own glossary and the value `own` of the field (DT-026). The glossary screen and the choice on the web form (DT-097). Adding terms to an existing glossary and copying one (DT-084, not scheduled). Editing the system glossary by an administrator (DT-090, not scheduled). Automatic extraction of terms from a document. Per-term forms for each grammatical case. The engine adapter's own hint support (DT-028 declares it; DT-025 may add an engine that has it).

## Open questions

- The threshold applies to Latin and Cyrillic words alike. Default: yes, with Cyrillic rows in the tables; a script-specific threshold is a later change if the tables show false matches.
- Maximum glossary size. Default: 2000 terms and 256 KiB, refused above that with a specific code.
- Whether a form applies to every target language. Default: yes in this version, since the seed holds names, model names and units that are written the same in every language; a form per language is a later change of the line format.
