---
id: DT-026
title: Let an account keep its own glossary and choose it for a translation
status: proposed
priority: P1
size: M
risk: low
epic: EP-04
depends_on: [DT-031, DT-040, DT-042, DT-096]
owns: [packages/glossary/src/own/**, packages/glossary/src/field-values/own.ts, packages/db/prisma/schema/ownglossary.prisma, packages/db/prisma/migrations/*_ownglossary/**, apps/api/src/glossary/**, packages/shared-types/src/errors/ownglossary.ts, packages/shared-types/src/errors/ownglossary.messages.json, docs/decisions/DT-026.md, docs/prompts/DT-026.md]
must_not_touch: [packages/engine/**, packages/glossary/seed/**]
---
## Goal

A user who does not want the system glossary keeps one glossary of their own and chooses it for a translation, on either door, and sees which glossary a job ran with.

## Context

Every translation runs with a glossary, and from DT-096 that is the system glossary: its tables, its seed, the line format, the matching rules, the post-engine step, the replacements list and the glossary field of the intake request all exist, and the field accepts one value, `system`. This ticket adds the second glossary the rule names: the account's own, of which an account has exactly one. Glossaries are not split by topic, there is no list of named glossaries to pick from, and there is no option to translate without one.

The order of work places this ticket after the YouTube link (DECISIONS.md, "The interface package, the administrator screen and account settings come before the YouTube link"), and it may be cut. With it cut the product is whole: every translation runs with the system glossary, and the field refuses `own` with a specific code.

An account's glossary has the line format and the term rules of DT-096: a line is `form` or `source = form`, and a key appears once. It is given as a list or as a file. It is stored in versions like the system glossary: a version is never edited, a change stores a new version, and a job records the glossary and the version it was accepted with, so a glossary edited while a job runs does not change that job.

The choice is the glossary field of the intake request. DT-096 owns the field file and this ticket does not edit it: the field takes its accepted values from the registry `packages/glossary/src/field-values/`, and this ticket adds the one file `own.ts` there, with the rule that refuses the value for an account whose glossary has no term. After the barrel generator has run the field accepts `system` and `own`, with `system` still the default. It reaches the REST route and the MCP start tool through the request schema, and the MCP door keeps its three tools; no glossary tool is added. The matching, the hint, the memo key field, the replacements list, the route that shows a job's glossary (`GET /jobs/:id/glossary`, DT-096 A6) and the glossary port of the improvement stage (DT-096 A8) are the code of DT-096 and are not repeated here: they receive another glossary and version. The subtitle path of A3 is DT-031, which this ticket depends on.

No route of this ticket can write to the system glossary. The routes take no glossary id at all: they act on the glossary of the signed-in account.

## Acceptance

A1. When the account's glossary is supplied as a list or as a file, the system shall parse it with the parser of DT-096, refuse a bad file with the code and the line numbers that parser gives, and store it as the one glossary of that account with a new version whenever its content changes; a second glossary for the same account cannot be created, and another account's glossary is answered as not found. → test: apps/api/src/glossary/own.int.spec.ts::lines of both forms, comments and a changed term give the expected terms and a new version, an account has one glossary, and a foreign glossary is not found

A2. The system shall accept the value `own` of the glossary field on both doors next to `system`, through the value file `packages/glossary/src/field-values/own.ts` alone and with the field file of DT-096 unchanged, keep `system` as the value of an absent field, refuse `own` for an account whose glossary has no term with a code whose message names the two ways forward, and record on the job the account's glossary and the version it was accepted with. → test: apps/api/src/glossary/doors.int.spec.ts::rest and the mcp start tool give the same replacements for the same request with own, an absent field still means the system glossary, own with an empty glossary is refused by code, and the tool list has three tools

A3. When a job runs with the account's own glossary, the system shall apply that glossary's terms by the rules of DT-096 on the Markdown, subtitle and PDF paths, shall apply no term of the system glossary, in the first correction and in the correction after an improved edit alike, and `GET /jobs/:id/glossary` (DT-096 A6) shall name the account's glossary and its version with the replacements. → test: apps/api/src/glossary/applied.int.spec.ts::a term only the account's glossary holds is enforced on all three paths, a term only the system glossary holds is left alone, and the job's glossary route names the glossary and version after a restart

A4. When the account's glossary is edited while a job that chose it is in flight, the system shall finish that job with the version it was accepted with, and the next job shall use the new version. → test: apps/api/src/glossary/versions.int.spec.ts::a job in flight keeps its version and the next job gets the new one

A5. The system shall leave the system glossary unchanged by every route of this ticket, for every role of the caller. → test: apps/api/src/glossary/system-untouched.int.spec.ts::every route of the glossary module, called by a user and by an administrator, leaves the system glossary's version unchanged

## Test plan

Integration tests run on Jest against PostgreSQL with the engine fake. A2 calls the REST route and the MCP start tool with the same request and compares the stored replacements.

The account's glossary versions and the glossary recorded on a job are durable records. A1 is the reader test for the stored terms, A3 for the job's glossary and version through the route a client calls, and A4 for the version a job keeps.

A5 walks the route table of the glossary module, so a route added later is covered without an edit to the test.

Mutation for A1: drop the account filter on the glossary lookup; the foreign glossary case goes red.

Mutation for A2: fall back to the system glossary when `own` is chosen and the glossary is empty; the doors test goes red on the missing refusal.

Mutation for A3: merge the system glossary's terms into the account's; the test goes red on the term only the system glossary holds.

Mutation for A4: resolve the glossary version when a unit runs and not when the job is accepted; the in-flight case goes red.

Mutation for A5: let the save route accept a glossary id; the test goes red on a changed system version.

## Must not

Write to the system glossary from a user action. Give an account a second glossary. Offer glossaries by topic or a list of named glossaries. Offer a value of the field that means no glossary. Re-implement the matching, the hint or the memo key field of DT-096. Edit `packages/intake/src/request-fields/glossary.ts` or any other file of DT-096.

## Out of scope

The system glossary, the line format, the matching rules and the replacements list (DT-096). The glossary screen and the choice on the web form (DT-097). Adding terms to an existing glossary and copying a glossary to change a value in it (DT-084, not scheduled). Editing the system glossary by an administrator (DT-090, not scheduled).

## Open questions

- What `own` means for an account that has no term yet. Default: the request is refused with a specific code that offers the system glossary or the glossary screen, because falling back silently would run the job with a glossary the user did not choose.
- Whether the account's glossary is applied on top of the system glossary. Default: no, a job runs with exactly one of the two, as the rule states; combining them is what the copy of DT-084 is for.
