---
id: DT-084
title: Let a user add terms to an existing glossary and change a value only in a copy of their own (deferred)
status: proposed
priority: P3
size: M
risk: high
epic: EP-04
depends_on: [DT-026, DT-097]
owns: [packages/glossary/src/additions/**, packages/glossary/src/copy/**, apps/api/src/glossary-changes/**, apps/web/src/glossary-changes/**, packages/ui/src/screens/translator/glossary-changes/**, docs/decisions/DT-084.md, docs/prompts/DT-084.md]
must_not_touch: [packages/glossary/seed/**]
---
## Goal

Deferred: not scheduled before submission. A user who works with an existing glossary can add a few translations of their own to it, and can replace a translation it already holds with the one that suits them by copying the glossary to themselves and changing the value in the copy.

## Context

This version has only the choice between the system glossary and the account's own (DT-026). Everything in this ticket is for later and nobody builds it now.

What a term is has been settled in DT-096: a line is `form` or `source = form`, the key of a term is the source when the line gives one and otherwise the form, and the value is the form. So "a term the glossary does not hold" is a key the glossary lacks, and "another value for a term it holds" is the same key with another form.

The rules are fixed requirements of this project.

- A term that a glossary does not hold is added directly into that glossary. That is how a glossary gets better.
- A value that a glossary already holds cannot be replaced there by a user. The only way to have another value is to copy the glossary to oneself and replace the value in the copy.
- A copy receives the updates of its original. The values the user replaced in the copy stay theirs.
- An addition to the system glossary takes effect only after it is approved in the administrator application (DT-092). Until then the system glossary is unchanged for everyone.
- The system glossary is never changed by a user action alone.

## Acceptance

A1. When a user adds a term that the glossary does not hold to their own glossary, the system shall store the term in that glossary as a new version, and a job submitted afterwards with that glossary shall use it. → test: packages/glossary/src/additions/add.int.spec.ts::a term the glossary lacks is added directly, the version changes and the next job applies it

A2. If a user gives a different value for a term the glossary already holds, then the system shall refuse the change with `glossary_value_exists`, whose message offers "copy this glossary to mine", and shall leave the glossary unchanged. → test: packages/glossary/src/additions/replace-refused.int.spec.ts::a second value for a held term is refused with the code and the offer, and the glossary's version is unchanged

A3. When a user copies a glossary to themselves and replaces a value in the copy, the system shall use the replaced value for that user's jobs that run with the copy, and the original shall be unchanged for every account, the copying user included when they choose the original. → test: packages/glossary/src/copy/copy.int.spec.ts::the copy carries the replaced value, the original's version and terms are the same before and after for two other accounts

A4. When the original of a copy gets a new term or a changed value, the system shall show the new term and the changed value in the copy, except for a term whose value the user replaced in the copy, which shall keep the user's value. → test: packages/glossary/src/copy/follow.int.spec.ts::a term added to the original appears in the copy, and a term the user replaced keeps the user's value after the original changes it

A5. When a user proposes a term for the system glossary, the system shall store it as a pending addition that no job uses, and the system glossary shall get it only through the approval of DT-092. → test: packages/glossary/src/additions/system-pending.int.spec.ts::a proposed system term is pending, a job with the system glossary does not apply it, and the system version is unchanged

A6. The system shall refuse every write to the system glossary that comes from a route a user can call, whatever the role of the caller's account on the translator, so that the system glossary changes only by the seed file (DT-096 A2) or by an approval (DT-092). → test: apps/api/src/glossary-changes/system-invariant.int.spec.ts::every glossary route called as a user and as an administrator signed in to the translator leaves the system glossary's version unchanged

## Test plan

Integration tests run on Jest against a real PostgreSQL with the engine fake. The copy, its replaced values and the pending additions are durable records; A3 and A4 read the copy through the function a job uses, and A5 reads the pending list through the function DT-092 will use.

A6 walks the route table of the glossary modules, so a route added later is covered without an edit to the test.

Mutation for A2: let the save route overwrite a held value; the refusal test goes red on the changed version.

Mutation for A3: store the replaced value on the original's row; the two other accounts see it and the test goes red.

Mutation for A4: copy the terms once at copy time; the term added to the original afterwards is missing from the copy and the test goes red.

Mutation for A5: apply a proposed system term at once; the job case goes red.

Mutation for A6: accept the system glossary's id in the add route for an administrator; the invariant test goes red.

## Must not

Change a value another account relies on. Write to the system glossary from a user route. Apply an addition to the system glossary before it is approved. Build any of this before the ticket is scheduled.

## Out of scope

The choice between the system glossary and the account's own (DT-026). The approval screen (DT-092). Editing the system glossary by an administrator (DT-090).

## Open questions

- When the original changes a value that the user replaced in the copy. Default: the user's replacement wins and stays, and the copy shows that the original now differs.
- Whether adding a term to one's own glossary needs any approval. Default: no, it takes effect at once; only the system glossary has an approval step.
- An account has exactly one glossary of its own (DT-026), and a copy is a glossary too. Default: the copy becomes part of the account's one glossary, as terms that follow the system glossary next to the terms the user wrote, so the choice on the form stays between two; a user who wants the copy and a separate glossary of their own would make that a third choice, which the rule of DT-026 excludes.
- Whether a copy can be made of another user's glossary. Default: no; a user copies the system glossary, the only glossary other than their own that they can see.
