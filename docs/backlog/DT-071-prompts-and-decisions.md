---
id: DT-071
title: Complete PROMPTS.md and DECISIONS.md with measured numbers and stated cuts
status: proposed
priority: P0
size: M
risk: high
epic: EP-08
depends_on: [DT-007, DT-047, DT-060, DT-061, DT-064, DT-076]
owns: [tools/docs-check/**, docs/decisions/DT-071*.md, docs/prompts/DT-071*.md]
must_not_touch: [PROMPTS.md, DECISIONS.md, README.md, apps/**, packages/**, docs/evidence/**]
---
## Goal

The two documents the brief asks for are complete and honest: every number in DECISIONS.md can be recomputed from data in the repository, every cut has a reason, and PROMPTS.md shows judgment, including what was rejected.

## Context

The brief: DECISIONS.md holds "what you cut and why, trade-offs taken knowingly, your measured cost per document and p95 latency, and what you'd build with three more weeks". PROMPTS.md documents "how you used AI to build this", what was delegated, what was written by hand, "and at least three cases where you rejected or corrected what the AI produced". The tips add: "Silent gaps read as oversights; stated ones read as judgment."

Both files are written from the first day and grow with the work. They are generated: `tools/gen/docs.mjs` (DT-007) assembles each from fragments under `docs/decisions/` and `docs/prompts/`, the content the files had at the start is kept as the first fragments, and every ticket adds its own fragment when it makes a decision or rejects what the AI produced. Nobody edits the two root files by hand.

This ticket therefore edits no root file by hand. It writes the closing fragments (the numbers, the list of cuts, the residual risks, what three more weeks would add, where the work stopped) and the checks that run over the assembled files and fail when something the brief asks for is missing. A trade-off that belongs to another ticket's work is written in that ticket's fragment; where such a fragment is missing at the end, the check names the heading and this ticket's fragment supplies it.

Runs after, when it ships: DT-062, and every other ticket outside the first list of the cut line in the backlog index. `tools/docs-check/cuts.mjs` writes the machine-readable list of cut tickets (`tools/docs-check/cuts.json`) that the README check of DT-070 and the procedure of DT-098 read. When a ticket is cut, A2 lists it with its reason and what the first version does instead, and the lines here change as follows: with DT-062 cut, the residual risks of A4 gain the entry "the hostile file corpus was not run through both doors as one suite"; with DT-032 cut, the entry on the YouTube link path leaves A4 and the heading on our own translation engine in A3 keeps its argument, since the refused caption requests were measured in the investigation; with DT-052 or DT-053 cut, A2 states that the rule on malicious uploads is not enforced in this version. The numbers of A1 come from DT-060, DT-061 and DT-064, which are in the first list, so no cut removes a required number.

Requirements that put text into these files: the observability stack and the delivery pipeline exist outside this repository and are described without names; the judge of the golden dataset is uncalibrated and DECISIONS.md says so directly; the refused requests for auto-translated captions are stated as the argument for running our own engine; a PDF is extracted and laid out inside the PDF engine, so for that format the one internal document structure is built from the strings the engine sends for translation and is not the source of the layout.

Nine corrections were made before any code was written, when the backlog and the screen prototype were read. PROMPTS.md already records them in its section "Where I overruled the AI": replacing the workspace's HTTP adapter, data access library and test runner on narrow probes; the opposite claim that the options were almost the same; dependencies left below the latest release because nothing forced the upgrade; glossaries by topic with a "None" option; limits printed on the upload form; an administrator view with no roles and no service of its own; a history list without pagination; a prototype with no route into Storybook; and an improvement stage that could not be seen. That text is part of the first fragment and this ticket does not rewrite it. A6 checks that each of the nine is still present in the assembled file, so a later edit of the first fragment cannot drop one.

The root files exist before any code. README.md, DECISIONS.md and PROMPTS.md were written ahead of the work, and a statement that is not true yet carries the marker `TODO(placeholder)`, which is the only placeholder form the generator accepts. Every ticket that owns part of one of these files updates the text that is there and removes the markers it makes true; no ticket creates the file. In DECISIONS.md the markers sit under the three numbers, the list of cuts and the three-more-weeks section, and this ticket's fragments replace each marked paragraph through the generator (DT-007 A6). The README's markers are removed by DT-070 and the tickets it names. A8 is the gate: at submission no marker is left in any of the three files. The checks of this ticket build the marker string at run time from two parts, so their sources hold no hit for the search of DT-099 A4. The same holds for their fixtures: a test that needs a file with a marked paragraph writes it into a temporary directory when it runs, with the marker built the same way, and no file committed under `tools/docs-check/` contains the marker.

`docs/design/screens.cut.json` belongs to DT-076, which this ticket depends on. This ticket reads it in A2 and never writes it; a cut is recorded there by the command of DT-076 A3, and the backlog index lists the file among the generated records that whoever runs the command commits.

## Acceptance

A1. The system shall give in the assembled DECISIONS.md the cost per document, the p95 latency and the translation quality number, each with the command that produced it, the path of its raw data under `docs/evidence/`, the machine and load conditions, and what dominates the cost; recomputing each from the raw data shall give the published value. → command: `node tools/docs-check/numbers.mjs` exits 0 and prints published and recomputed values side by side

A2. If a ticket in the backlog index is deferred, dropped or not finished at submission, then the system shall list it in DECISIONS.md under what was cut, with the reason and what the first version does instead, and if such a ticket builds a screen of the inventory and is missing from `docs/design/screens.cut.json` (DT-076 A3), or if a ticket that is finished has no `docs/decisions/DT-NNN.md`, then the check shall fail and name it. → command: `node tools/docs-check/cuts.mjs` exits 0 after comparing `docs/backlog/INDEX.md` and the status line of every ticket file with the section

A3. The system shall state in DECISIONS.md these trade-offs, each as its own heading: machine translation with model improvement against the brief's wording "using an LLM"; the JavaScript Agents SDK against the Python package the brief names; runtime parts in submodules; accounts in the first version; files on one host's volume with no replication; the uncalibrated judge; observability and delivery operated outside the repository, with no names; our own translation engine because requests for auto-translated captions were refused with HTTP 429 three times out of three; PDF extraction and layout done inside the PDF engine, with the internal document structure built beside it from the bridged strings. → command: `node tools/docs-check/sections.mjs DECISIONS.md trade-offs` exits 0 and lists nine headings

A4. The system shall state in DECISIONS.md the residual risks that remain by design: a kernel escape from a shared-kernel parser container; a provider call whose outcome is unknown, bounded by the per-document cap; prompt injection, for which no complete prevention exists; the YouTube link path on cloud addresses when that path shipped; and one entry per cut ticket whose cut form Context lists. → command: `node tools/docs-check/sections.mjs DECISIONS.md residual-risks --cuts tools/docs-check/cuts.json` exits 0 and lists the entries the cut list requires, three at least

A5. The system shall state in DECISIONS.md what three more weeks would add, in order, and where the work stopped and why. → command: `node tools/docs-check/sections.mjs DECISIONS.md three-more-weeks,where-we-stopped` exits 0

A6. The system shall record in the assembled PROMPTS.md what was delegated to AI and what the author wrote, and at least three cases where AI output was rejected or corrected, each with what was proposed, what was decided instead and why, and at least one approach that failed; the nine corrections named in Context shall each still be present. → command: `node tools/docs-check/sections.mjs PROMPTS.md delegated,written-by-author,rejected-cases,failed-approach,corrections` exits 0, counts three or more rejected cases and finds the nine corrections by the key phrases listed in `tools/docs-check/corrections.json`

A7. If a statement in either file names a file, a command or a setting, then the system shall verify that it exists in the repository as described, and a statement the code no longer follows shall fail the check and name the fragment it came from. → test: tools/docs-check/claims.spec.mjs::a claim about a removed file fails and names its fragment

A8. If either assembled file or the README contains the marker `TODO(placeholder)`, or either assembled file differs from what the generator produces from the fragments, holds fewer than three rejected or corrected cases, or lacks a heading the brief requires, then the system shall fail the check. → command: `node tools/docs-check/complete.mjs` exits 0 after `grep -n "TODO(placeholder)" PROMPTS.md DECISIONS.md README.md` prints nothing and `node tools/gen/docs.mjs --check` exits 0, and `git grep -n -F "TODO(placeholder)" -- tools/docs-check` prints nothing

## Test plan

`numbers.mjs` is the reader of the evidence files as durable records: it reads the raw rows written by DT-060, DT-061 and DT-064 and recomputes each published value with the recompute command those tickets ship. A published number without raw data fails.

`claims.spec.mjs` extracts paths, commands and setting names from both assembled files and checks them against the tree and the configuration schema. The generator records which fragment each line came from, and the check reports it.

The fragments are a durable record with two readers: the generator, and these checks over what it assembled. A3 and A6 run on the assembled files, so a heading that exists in a fragment and is lost in assembly fails here.

The last grep of A8 keeps the final audit's published command passable. A finished sentence that happens to contain one of the two phrases is reworded in its fragment.

Mutation for A1: change one digit of a published number in a copy of the fragment; the numbers check goes red.

Mutation for A2: mark a finished ticket as deferred in a copy of the index; the cuts check goes red until the section lists it. Second mutation: remove the decision fragment of one finished ticket in a copy of the tree; the check goes red and names the ticket.

Mutation for A3: remove the heading about the PDF engine from the fragment that holds it; the sections check goes red with eight headings.

Mutation for A8: edit one word of the assembled DECISIONS.md by hand; the completeness check goes red on the generator comparison. Second mutation: commit a fixture file with a marked paragraph under `tools/docs-check/`; the last grep of A8 prints it and the line goes red.

## Must not

Write a number that was not measured. Present a cut as a feature. Edit PROMPTS.md or DECISIONS.md by hand. Name a product or service of the observability stack or the delivery pipeline that is not part of this repository. Give a private project or tool of the author by name, or describe one beyond the level the first fragments carry, which is the standard DT-099 A6 judges by; the AI models used and how work was routed between them are what the brief asks PROMPTS.md for and are no such detail.

## Out of scope

The README (DT-070). Producing the measurements (DT-060, DT-061, DT-064). The generator and the first fragments (DT-007). The fragments of other tickets.

## Open questions

- How much of the working log goes into PROMPTS.md. Default: the decisions with their rejected alternatives, and no raw transcripts; a rejected case that needs its transcript to be understood would be quoted in a few lines.
- Whether a ticket may own more than one fragment. Default: yes, any file whose name starts with the ticket id, which is what this ticket's `owns` assumes, beside the mandatory `docs/decisions/DT-NNN.md`, which every ticket writes under exactly that name; if the generator of DT-007 allows one file per ticket only, the closing sections become sections of one fragment.
