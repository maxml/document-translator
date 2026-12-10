---
id: DT-099
title: Audit the finished repository against the assessment and publish it
status: proposed
priority: P0
size: L
risk: high
epic: EP-07
depends_on: []
owns: [docs/audit/**]
must_not_touch: [apps/**, packages/**]
---
## Goal

Before the repository is handed in, a reviewer who took no part in building it confirms that every line of the assessment is met by something that was run and observed, and only then is the repository made public.

## Context

This is the last ticket. It depends on every other ticket that is not dropped.

The audit is done by a fresh agent on the strongest available model (Claude Opus), started with no context from the build sessions. It receives only the repository URL and `docs/Stark_Future_SE_Assessment.md`. It works from a fresh clone in an empty directory, the way the company's reviewers will.

The auditor reports. It does not fix. A finding goes back as a ticket, and the audit is repeated from a new clone after the fixes.

## Acceptance

A1. The audit produces `docs/audit/compliance.md`: a table with one row per requirement in the assessment. Every row of these sections is present: Minimum Viable Product, Hard Requirements, What We're Evaluating (each bullet), How We Test (each step), Before Submitting (each checkbox), What Impresses Us. Columns: requirement quoted word for word, verdict (met, partly, not met, cut on purpose), evidence (the command run and what it printed, or file and line), and where it was verified.

A2. No row is marked met on the strength of a document saying so. Each met row has a command that was run during the audit, or for a document requirement, the section that satisfies it.

A3. The steps under How We Test are executed in order on a fresh clone made without submodules:
- `docker compose up --build` completes with no `.env` edits beyond the provider key
- a PDF is uploaded through the web UI and a translated PDF comes back and opens
- the second format works end to end
- the MCP server is configured in a clean Claude Code profile from the README alone, and a document is translated through MCP without the web UI
- the stack is stopped with `docker compose kill` while a translation is running and started again; the job finishes or fails with a specific reason, no chunk is billed twice according to the ledger, and the output is not corrupt
- a corrupt file, an oversized file and an unsupported type each produce a specific error

A4. Every feature the README describes is exercised once, and any that does not work as described is a finding.

A5. Every number in `DECISIONS.md` (cost per document, p95 latency, quality metric) is recomputed by the auditor from the raw data or by rerunning the measurement, and the recomputed value is written next to the published one.

A6. `PROMPTS.md` contains at least three cases where AI output was rejected or corrected, and `DECISIONS.md` states what was cut and why, the trade-offs, and what three more weeks would add. Both files were started on the first day and grew with the work, so the auditor checks each statement in them against the repository as it is now: a decision the code no longer follows is a finding. → command: `grep -n -i -e "not measured yet" -e "before submission" PROMPTS.md DECISIONS.md` returns nothing

A7. The test suite passes with no provider key in the environment. → command: the suite's command, with the key unset, exits 0

A8. No secret is in the tree or in history. → command: a secret scanner over the full history reports nothing; `.env.example` exists and `.env` is ignored

A9. Nothing private is in the tree: no machine paths, no names of other projects, no personal data. → command: grep for `/home/` and the agreed deny list over tracked files returns nothing

A10. The audit ends with one verdict line: ready, or not ready with the list of blocking rows.

A11. Only when the verdict is ready and the owner has confirmed it, the repository is made public and that is verified:

```
gh repo edit maxml/document-translator --visibility public --accept-visibility-change-consequences
```

→ command: `gh repo view maxml/document-translator --json visibility` prints `PUBLIC`, and `git clone https://github.com/maxml/document-translator.git` succeeds with no credentials configured

## Must not

Change product code, tests or documents other than files under `docs/audit/`. Mark a row met without evidence. Run the visibility command while any row is not met and not explicitly accepted by the owner as a stated cut.

## Open questions

- `depends_on` is filled in once the feature tickets are written.
