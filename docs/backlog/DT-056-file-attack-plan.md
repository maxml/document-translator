---
id: DT-056
title: Publish the file attack plan with one expected code per case
status: proposed
priority: P1
size: S
risk: high
epic: EP-01
depends_on: [DT-013]
owns: [docs/security/file-attack-plan.md, tools/attack-plan/**, docs/decisions/DT-056.md, docs/prompts/DT-056.md]
must_not_touch: [apps/**, packages/**, services/**]
---
## Goal

The list of hostile inputs the service is tested against is published, with how each is built by hand and exactly one expected result for each, so the attack suite and a reader work from the same file.

## Context

The brief says the reviewers "feed it the edge cases" and names a corrupt file, a huge file and an unsupported type. It rewards layering that puts both front doors on one core, and the proof of that layering is that the same hostile corpus gets the same verdict through each door.

The plan is that corpus as a document. The suite that builds the files and runs them through the REST door and the MCP door is DT-062, which generates its cases from this file. The design the cases attack is recorded by DT-013.

What a signature match does to the account is part of the expected result: a confirmed malicious file is deleted and the account is blocked, and the standard antivirus test file is a signature match. A broken, oversized or unsupported file is a different case and blocks nobody.

A file can earn two reject codes, for example an archive, which is an unsupported type, that holds the antivirus test string. The quarantine decides such a file by one rule (DT-050 A4): every inspector runs to a verdict, a malicious verdict wins over every other code, and among the others the inspector earliest in the declared order gives the code. The plan applies that rule when it names the one expected code of a case, and says for each such case which codes competed.

## Acceptance

A1. The system shall publish `docs/security/file-attack-plan.md` with, for every case, an id, how the input is built by hand, and exactly one expected result code from the error catalogue, covering type confusion and file names (including control characters and a Cyrillic name), PDF structure and active content, bombs and size, the antivirus test file and active Markdown, text aimed at the model, link tricks, hostile subtitle files, a hostile language argument, and attacks on the endpoint itself. → command: `node tools/attack-plan/check.mjs` exits 0 and prints the case count per group

A2. If a case has no expected code, has more than one, names a code that the error catalogue does not contain once the catalogue exists, or repeats an id, then the system shall fail the check and name the case, and for a case that lists competing codes the expected code shall be the one the precedence rule gives: the signature match code when one competes, with the account state blocked. → test: tools/attack-plan/check.spec.mjs::a case with no code, two codes, an unknown code or a repeated id fails, and a case with competing codes whose expected code is not the one the rule gives fails

A3. The system shall state for every case whose expected result is a signature match the account state after it (blocked), and for every other rejected case that the account is unchanged, and shall export the cases as `tools/attack-plan/cases.json` generated from the document. → command: `node tools/attack-plan/check.mjs --export --check` exits 0

## Test plan

`check.mjs` is the reader of the plan as a durable record. DT-062 generates its corpus and its expected verdicts from `cases.json`, so a case in the plan without a test, or a test without a case, fails there.

Before the error catalogue exists, the check validates the shape of the codes only and says so in its output; from the moment the catalogue's barrel exists it validates membership. No later ticket has to switch that on.

Mutation for A2: give one fixture case two expected codes; the check test goes red.

Mutation for A2, the precedence: expect `unsupported_type` for the archive that holds the test string; the check test goes red and names the case.

## Must not

Download or store live malware: the only malware-like content is the standard antivirus test string. Describe a case by linking to a file outside the repository. Give a case two acceptable results.

## Out of scope

Building and running the corpus (DT-062). The records behind the design (DT-013). The codes themselves, which belong to the tickets that own each error domain.

## Open questions

- The softer rule for the antivirus test file. Default: the plan expects the account to be blocked after it, as for any signature match; if the rule is changed to reject the test file without blocking, the expected account state of that one group changes here and in DT-052 and DT-053 together.
