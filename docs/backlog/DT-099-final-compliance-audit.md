---
id: DT-099
title: Audit the finished repository against the assessment and publish it
status: proposed
priority: P0
size: M
risk: high
epic: EP-08
depends_on: [DT-098]
owns: [docs/audit/compliance.md, docs/audit/statements.md, docs/audit/other-projects.md, docs/audit/terms.json, docs/audit/check.mjs, docs/audit/check.spec.mjs, docs/audit/numbers.txt, docs/audit/publish.sh, docs/audit/publish.spec.mjs, docs/decisions/DT-099.md, docs/prompts/DT-099.md]
must_not_touch: [apps/**, packages/**, services/**, tools/**, README.md, PROMPTS.md, DECISIONS.md, docs/audit/procedure/**]
---
## Goal

Before the repository is handed in, every line of the assessment is matched to something that was run and observed on a fresh clone, and only then is the repository made public.

## Context

This is the last ticket. It depends on DT-098, which runs the brief's test procedure on a fresh clone after every ticket that ships. A ticket that is cut must appear in DECISIONS.md as a stated cut (DT-071 A2), and its requirement row here is marked "cut on purpose".

The audit starts from the repository URL and `docs/Stark_Future_SE_Assessment.md` and nothing else. It uses the transcripts that DT-098 saved under `docs/audit/procedure/` as evidence, and reruns a step when a transcript is older than the commit being audited.

The audit reports. It does not fix. A finding goes back as a ticket, and the audit is repeated from a new clone after the fixes.

This ticket is the gate that the documents are true and complete at hand-over. README.md, DECISIONS.md and PROMPTS.md were written ahead of the code with `TODO(placeholder)` on what was not true yet, and the tickets that own their content (DT-070, DT-071 and the tickets they name) fill them in and keep their own checks. The absence of the marker proves little, so the auditor verifies each statement against the running stack or a recorded run (A4).

It is also the gate that the repository does not tell about the author's other projects (A6). The auditor judges this sentence by sentence and reports each sentence. A term list gives the floor: every hit must have a row. The list is no whole check, because a sentence can describe another project without any listed word. The standard for every sentence is one property: a mention of another project, tool or setup of the author is allowed when it carries no name of it and no detail of how it works, and it is a finding when it names it or describes it. "The workspace this project began from already ships this option" and "the observability stack exists outside this repository" pass; a sentence that says what that workspace or that stack is made of, how it is operated or what it is called does not. The number of such mentions is not limited.

A8 is carried out last.

## Acceptance

A1. The system shall hold `docs/audit/compliance.md` with one row per requirement in the assessment, for every item of these sections: Minimum Viable Product, Hard Requirements, What We're Evaluating (each bullet), How We Test (each step), Before Submitting (each checkbox), What Impresses Us; each row shall quote the requirement word for word and carry a verdict (met, partly, not met, cut on purpose), the evidence (the command run and what it printed, or file and line) and where it was verified. → command: `node docs/audit/check.mjs --rows` exits 0 and prints the row count per section, equal to the count of items in the assessment

A2. If a row is marked met without a command that was run during the audit or, for a document requirement, the section that satisfies it, then the system shall fail the evidence check and name the row. → command: `node docs/audit/check.mjs --evidence` exits 0 and prints zero met rows without evidence

A3. When the audit runs, the system shall recompute every number in `DECISIONS.md` (cost per document, p95 latency, quality metric) from the raw rows or by rerunning the measurement, and shall write the recomputed value next to the published one. → command: `node tools/docs-check/numbers.mjs` exits 0, and its output is saved as `docs/audit/numbers.txt`

A4. When the audit runs, the system shall find no `TODO(placeholder)` marker in any tracked file, shall hold in PROMPTS.md at least three rejected or corrected AI outputs and in DECISIONS.md the cuts, the trade-offs and what three more weeks would add, and shall list in `docs/audit/statements.md` every statement of README.md, DECISIONS.md and PROMPTS.md that describes behaviour, an address, a command or a number, each with how the auditor checked it: a documented command was run against the running stack and its result recorded, a documented number was compared with its evidence file, a described behaviour or address was observed on the stack or in a recorded run; a statement that could not be verified shall be listed as such and shall block the verdict. → command: `git grep -n "TODO(placeholder)" -- . ':!docs/backlog'` prints nothing, and `node docs/audit/check.mjs --statements` exits 0 after finding a row for every command block, number and address the three files contain and zero rows marked unverified

A5. The system shall contain nothing private in tracked files: no machine paths, no names of other projects, no personal data. → command: `git grep -n -e "/home/" -e "/Users/" -- . ":!docs/backlog" ":!docs/Stark_Future_SE_Assessment.md"` prints nothing, and the deny list check over tracked files prints nothing

A6. The system shall not name or describe the author's other projects: the auditor shall read the tracked files and list in `docs/audit/other-projects.md` every sentence that mentions another project, tool, service or setup of the author (the workspace this project began from, earlier projects, an observability or delivery setup operated elsewhere, a tracker, a working journal, a knowledge base, internal tools, subscription or model-routing details), with the file, the line and one of two judgements per sentence: `allowed`, when the sentence carries no name of the other project or tool and no detail of how it works, or `finding`, when it names it or describes it; each finding shall be removed or reduced until it is allowed, and the audit shall end with no finding. → command: `node docs/audit/check.mjs --other-projects` exits 0 after finding a judgement for every listed sentence, a row for every hit of the term list, and no sentence judged `finding`

A7. When the audit ends, the system shall close `docs/audit/compliance.md` with one verdict line: ready, or not ready with the list of blocking rows. → command: `tail -n 1 docs/audit/compliance.md` starts with `Verdict: ready` or `Verdict: not ready`

A8. When the verdict line reads `Verdict: ready`, the system shall make the repository public only through `docs/audit/publish.sh`, which prints the verdict line, refuses to continue until the repository name is typed back at an interactive prompt, then runs the command below and verifies the visibility:

```
gh repo edit maxml/document-translator --visibility public --accept-visibility-change-consequences
```

→ command: `gh repo view maxml/document-translator --json visibility` prints `PUBLIC`, and `git clone https://github.com/maxml/document-translator.git` succeeds with no credentials configured

## Test plan

`docs/audit/check.mjs` is the reader of the compliance table: it parses the table, counts rows against the assessment file, and refuses a met row with an empty evidence cell. It is written as the first step of the audit and has a test on a fixture table with a missing row and an unevidenced met row.

The deny list used in A5 is kept outside the repository, because a list of private names in a public repository would publish them. The backlog folder is left out of the path grep because its tickets quote the grep patterns themselves.

The documents use the marker `TODO(placeholder)` for anything unfinished, and A4 fails on any hit in a tracked file outside the backlog folder, whose tickets state the rule and quote the marker. No exception is judged by hand: every check and generator that searches for the marker or writes it builds the string at run time from two parts (DT-007, DT-071 and this ticket's own check do so), so their sources hold no hit. `tools/docs-check/complete.mjs` belongs to DT-071 and counts the rejected cases and the required headings; the auditor runs it and does not rely on it.

`docs/audit/statements.md` and `docs/audit/other-projects.md` are durable records with a reader: `docs/audit/check.mjs` extracts every fenced command block, every number with a unit and every address from the three documents and fails when one has no row, and reruns the term list and fails when a hit has no row. Its tests use fixtures: a document with a command that has no row, a row marked unverified, and a sentence with a listed term and no judgement.

The term list of A6 names kinds of thing in general words (starter, template, began from, tracker, journal, knowledge base, subscription, routing, outside this repository) and is kept in the repository; names of the author's projects and tools are on the deny list of A5, which is kept outside it.

Mutation for A4: delete the row of one documented command from the statement list; the statements check goes red and names the command.

Mutation for A6: add to a tracked document a sentence that says which parts the workspace this project began from is made of; the check goes red on a term hit with no row, and with the row added and judged `finding` it stays red until the sentence is reduced.

Mutation for A4, the marker: write the marker as one literal string in the source of a check; the grep of A4 prints that line and the line goes red.

`docs/audit/publish.sh` has a test with the visibility command replaced by a stub: with a verdict line that is not `Verdict: ready` the stub is not called, with a wrong name typed the stub is not called, and with no terminal attached the script exits non-zero before the prompt.

Mutation for A8: remove the typed confirmation; the publish test goes red because the stub is called with no input.

Mutation for A2: mark one row met and clear its evidence cell; the evidence check goes red.

## Must not

Change product code, tests or documents other than this ticket's files under `docs/audit/`. Mark a row met without evidence. Mark a statement verified because its marker is gone. Run the visibility command while any row is not met and is not listed in DECISIONS.md as a stated cut.

## Out of scope

Running the test procedure, the README features, the suite without a key, the secret scan, the interface comparison and the version check (DT-098).

## Open questions

- Requirements that the project answers differently from the brief's wording: "translates the content using an LLM" (the model improves a machine translation), the `openai-agents` package (the JavaScript SDK is used), and runtime parts in submodules. Default: each is marked "met with a stated trade-off" only when DECISIONS.md carries the trade-off under its own heading, and "not met" otherwise.
- A ticket that is cut. Default: it is listed in DECISIONS.md by DT-071, the README and the procedure take its cut form, and its row here reads "cut on purpose"; a cut made after the audit started means the audit is repeated.
