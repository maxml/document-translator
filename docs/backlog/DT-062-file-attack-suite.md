---
id: DT-062
title: Run the file attack suite through both doors
status: proposed
priority: P1
size: M
risk: high
epic: EP-07
depends_on: [DT-032, DT-042, DT-052, DT-053, DT-054, DT-055, DT-056, DT-059]
owns: [tools/attack/**, docs/evidence/attack/**, docs/decisions/DT-062.md, docs/prompts/DT-062.md]
must_not_touch: [apps/**, packages/**]
---
## Goal

Every hostile file and link in the attack plan is sent at the running stack through the web door and through the MCP door, and each one ends with the expected specific answer while the service stays up.

## Context

The brief: "Feed it the edge cases: corrupt file, huge file, unsupported type" and "Thoughtful failure handling that survives us trying to break it". The cases are listed in `docs/security/file-attack-plan.md` (DT-056): type confusion and file names, PDF structure and active content, bombs and size, malware test strings and active Markdown, model and link inputs, and attacks on the endpoint itself.

The unit and integration tests of the safety tickets prove each guard in isolation. This suite proves them together on the compose stack, and it is the proof of the layering claim the brief weighs: both doors call one intake function (DT-045), so the same file gets the same verdict whichever door it comes through. That makes the suite part of what the brief asks for.

The PDF engine is a third-party parser of user files, so the corpus is also run straight through its service as recorded runs (DT-059).

A signature match blocks the account that uploaded the file (DT-053), and the standard antivirus test string is a signature match. The suite therefore uses one account for the test string cases and asserts that it ends blocked, and a second account for everything else.

## Acceptance

A1. The system shall build the whole corpus by script from the cases of the attack plan, with one expected code per case, using hand-written bytes and the standard antivirus test string only, and the build shall fail when a case of the plan has no corpus entry. → command: `tools/attack/build.sh` exits 0 and `tools/attack/check-plan.mjs` reports every plan id present in `tools/attack/cases.json`

A2. When each case is submitted through the REST door and through the MCP door, the system shall return the expected code on both, and the two verdicts shall be equal for every case. → command: `tools/attack/run.sh doors` exits 0 and prints one line per case with the REST code, the MCP code and `match`

A3. When each PDF case is given to the PDF engine service directly as a run, the system shall end the run by the deadline with the service's limits intact, no outbound connection, no write outside its work directory, and no child process and no `runs` row in the running state left after the case. → command: `tools/attack/run.sh pdf-engine` exits 0 and prints the exit reason, peak memory and `children=0` per case

A4. When fuzzed subtitle files, fuzzed Markdown files and fuzzed values of the `lang` argument of the link path are submitted, the system shall answer each with a catalogue code or a success, and no answer shall be a 5xx. → command: `tools/attack/run.sh fuzz --seed 1` exits 0 and prints zero 5xx

A5. While the suite runs, the system shall answer the liveness endpoint after every case, and when the suite ends no bytes shall remain in the quarantine volume and no upload row shall be in a non-terminal state. → command: `tools/attack/run.sh doors` ends with `liveness_failures=0 quarantine_files=0 open_rows=0`

A6. The system shall write one result row per case and door under `docs/evidence/attack/`, with expected code, observed code and versions, and a summary command shall print the pass count from those rows. → command: `node tools/attack/summary.mjs docs/evidence/attack/<run>` prints the same totals as the run and exits 0

A7. When the test string cases have been submitted, the system shall refuse the next request of the account that sent them with `account_blocked` on the REST door and on the MCP door, and shall keep serving the second account. → command: `tools/attack/run.sh doors` ends with `test_string_account=blocked_on_both_doors other_account=ok`

A8. Where the optional generic web scan is run, the system shall scan the API described by the OpenAPI document on localhost only and store its report next to the suite results. → command: `tools/attack/run.sh webscan` refuses any target that is not localhost and writes a report file

## Test plan

The suite runs against the compose stack with the real scanner, the real parser sandbox and the real PDF engine. The link cases use recorded fixtures of the transcript tool, so no request leaves the machine. Every tool is pointed at containers started on localhost.

Asserted cases inside A2: the standard antivirus test string in four placements; a PNG named as a PDF; a truncated PDF; a PDF with a user password; a PDF with JavaScript; a stream that inflates to 1 GiB; a 500 MB body; Markdown with a NUL byte; a link with a userinfo trick; a link to an internal address.

The test string cases run last for their account, since each later request of that account is refused. The run lifts the block at the end through the administrator route with a reason, so the stack is left usable.

A6 is the reader test for the result rows.

Mutation for A7: make the port of DT-053 a no-op in a patched copy of the stack; the run goes red on `test_string_account`.

Mutation for A2: make the MCP tool skip the quarantine and read the file directly; the verdict match goes red.

Mutation for A3: start the PDF engine service without its memory limit; the bomb case goes red.

Mutation for A5: disable the quarantine recovery routine; the open row count goes red after the kill cases.

## Must not

Download or store live malware. Point the suite or the web scan at any host other than localhost. Mark a case passed because the request failed for a different reason than the expected code. Leave the test accounts or their files behind after the run.

## Out of scope

Fixing a guard that the suite finds broken: the finding goes back to the ticket that owns the guard. Attacks on the model through document text (DT-051 owns those cases and their checks; this suite submits the files and checks that the job ends). Network attacks below HTTP.

## Open questions

- Whether the suite runs in CI. Default: the `doors` run with the small cases on every push to the main branch, the bombs and the PDF engine run nightly and by hand, because they take minutes and gigabytes.
- The blocking outcome expected for the test string cases. Default: the account is blocked, as A7 says. If the softer rule described in DT-053 is taken, A7 expects the account unblocked; the expected code `test_file_detected` stays.
