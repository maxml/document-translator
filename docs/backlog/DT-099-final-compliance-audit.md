---
id: DT-099
title: Audit the finished repository against the assessment and publish it
status: proposed
priority: P0
size: M
risk: high
epic: EP-08
depends_on: [DT-098]
owns: [docs/audit/compliance.md, docs/audit/check.mjs, docs/audit/check.spec.mjs, docs/audit/numbers.txt, docs/audit/publish.sh, docs/audit/publish.spec.mjs, docs/decisions/DT-099.md, docs/prompts/DT-099.md]
must_not_touch: [apps/**, packages/**, services/**, tools/**, README.md, PROMPTS.md, DECISIONS.md, docs/audit/procedure/**]
---
## Goal

Before the repository is handed in, every line of the assessment is matched to something that was run and observed on a fresh clone, and only then is the repository made public.

## Context

This is the last ticket. It depends on DT-098, which runs the brief's test procedure on a fresh clone after every ticket that ships. A ticket that is cut must appear in DECISIONS.md as a stated cut (DT-071 A2), and its requirement row here is marked "cut on purpose".

The audit starts from the repository URL and `docs/Stark_Future_SE_Assessment.md` and nothing else. It uses the transcripts that DT-098 saved under `docs/audit/procedure/` as evidence, and reruns a step when a transcript is older than the commit being audited.

The audit reports. It does not fix. A finding goes back as a ticket, and the audit is repeated from a new clone after the fixes.

A7 is carried out last.

## Acceptance

A1. The system shall hold `docs/audit/compliance.md` with one row per requirement in the assessment, for every item of these sections: Minimum Viable Product, Hard Requirements, What We're Evaluating (each bullet), How We Test (each step), Before Submitting (each checkbox), What Impresses Us; each row shall quote the requirement word for word and carry a verdict (met, partly, not met, cut on purpose), the evidence (the command run and what it printed, or file and line) and where it was verified. → command: `node docs/audit/check.mjs --rows` exits 0 and prints the row count per section, equal to the count of items in the assessment

A2. If a row is marked met without a command that was run during the audit or, for a document requirement, the section that satisfies it, then the system shall fail the evidence check and name the row. → command: `node docs/audit/check.mjs --evidence` exits 0 and prints zero met rows without evidence

A3. When the audit runs, the system shall recompute every number in `DECISIONS.md` (cost per document, p95 latency, quality metric) from the raw rows or by rerunning the measurement, and shall write the recomputed value next to the published one. → command: `node tools/docs-check/numbers.mjs` exits 0, and its output is saved as `docs/audit/numbers.txt`

A4. The system shall hold in the assembled PROMPTS.md at least three rejected or corrected AI outputs, and in DECISIONS.md the cuts, the trade-offs and what three more weeks would add, with no unfinished marker, and if a statement in either file is one the repository no longer follows, then the audit shall record it as a finding. → command: `node tools/docs-check/complete.mjs` exits 0 and `grep -n "TODO(placeholder)" PROMPTS.md DECISIONS.md` prints nothing

A5. The system shall contain nothing private in tracked files: no machine paths, no names of other projects, no personal data. → command: `git grep -n -e "/home/" -e "/Users/" -- . ":!docs/backlog" ":!docs/Stark_Future_SE_Assessment.md"` prints nothing, and the deny list check over tracked files prints nothing

A6. When the audit ends, the system shall close `docs/audit/compliance.md` with one verdict line: ready, or not ready with the list of blocking rows. → command: `tail -n 1 docs/audit/compliance.md` starts with `Verdict: ready` or `Verdict: not ready`

A7. When the verdict line reads `Verdict: ready`, the system shall make the repository public only through `docs/audit/publish.sh`, which prints the verdict line, refuses to continue until the repository name is typed back at an interactive prompt, then runs the command below and verifies the visibility:

```
gh repo edit maxml/document-translator --visibility public --accept-visibility-change-consequences
```

→ command: `gh repo view maxml/document-translator --json visibility` prints `PUBLIC`, and `git clone https://github.com/maxml/document-translator.git` succeeds with no credentials configured

## Test plan

`docs/audit/check.mjs` is the reader of the compliance table: it parses the table, counts rows against the assessment file, and refuses a met row with an empty evidence cell. It is written as the first step of the audit and has a test on a fixture table with a missing row and an unevidenced met row.

The deny list used in A5 is kept outside the repository, because a list of private names in a public repository would publish them. The backlog folder is left out of the path grep because its tickets quote the grep patterns themselves.

The assembled files use the marker `TODO(placeholder)` for anything unfinished (DT-071), and A4 fails on any hit. `tools/docs-check/complete.mjs` belongs to DT-071 and counts the rejected cases and the required headings.

`docs/audit/publish.sh` has a test with the visibility command replaced by a stub: with a verdict line that is not `Verdict: ready` the stub is not called, with a wrong name typed the stub is not called, and with no terminal attached the script exits non-zero before the prompt.

Mutation for A7: remove the typed confirmation; the publish test goes red because the stub is called with no input.

Mutation for A2: mark one row met and clear its evidence cell; the evidence check goes red.

## Must not

Change product code, tests or documents other than this ticket's files under `docs/audit/`. Mark a row met without evidence. Run the visibility command while any row is not met and is not listed in DECISIONS.md as a stated cut.

## Out of scope

Running the test procedure, the README features, the suite without a key, the secret scan, the interface comparison and the version check (DT-098).

## Open questions

- Requirements that the project answers differently from the brief's wording: "translates the content using an LLM" (the model improves a machine translation), the `openai-agents` package (the JavaScript SDK is used), and runtime parts in submodules. Default: each is marked "met with a stated trade-off" only when DECISIONS.md carries the trade-off under its own heading, and "not met" otherwise.
- A ticket that is cut. Default: it is listed in DECISIONS.md by DT-071, the README and the procedure take its cut form, and its row here reads "cut on purpose"; a cut made after the audit started means the audit is repeated.
