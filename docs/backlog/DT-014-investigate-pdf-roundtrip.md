---
id: DT-014
title: Record the choice of an existing PDF engine with the runs that decide how it is used
status: proposed
priority: P0
size: M
risk: high
epic: EP-01
depends_on: [DT-002]
owns: [docs/adr/0023-*, tools/probes/pdf-engine/**, docs/research/pdf/**, docs/decisions/DT-014.md, docs/prompts/DT-014.md]
must_not_touch: [apps/**, packages/**, services/**, vendor/**]
---
## Goal

The riskiest part of the minimum product, PDF in and translated PDF out with the layout kept, rests on a recorded choice of an existing engine, with the runs that decide how our pipeline may use it.

## Context

DECISIONS.md, "An existing project handles PDF, attached as a submodule": PDF handling is not written here. An existing open-source project is found and attached as a git submodule, submodules stay, and the README gives the exact clone command. This project accepts an AGPL-3.0 component that runs unmodified in its own container; the PDF engine candidates carry the same licence and are treated the same way.

The brief's minimum product is a PDF in and a translated PDF out, and the tickets that deliver it (DT-030, DT-059, DT-038, DT-039, DT-065) pin and drive the engine this record names. None of them can start before it.

Record 0023 compares the candidates that were run on the same files (a report, a two-column paper, tables, a scan), the option of using the translation engine's own file endpoint, and writing our own, on: layout kept, Cyrillic output, how a translator of ours is plugged in without a fork, behaviour on broken input, licence, and how many people maintain it.

The engine is pdf2zh-next 2.10.2 (with BabelDOC 0.7.1), image digest `sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453`, driven through its command translator, with the translation engine at digest `sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2`. Three runs in `tools/probes/pdf-engine/` decided how the pipeline uses it, and the dependent tickets cite these results. The numbers below are from the first full run of the scripts; this ticket publishes the scripts and their output with the record, and a rerun that differs changes the record.

First, placeholders. The engine puts formatting and formula placeholders into the strings it asks to have translated. They have one shape, `{vN}`. Of 98 requests that carried placeholders, 96 came back with every placeholder intact, and the translation engine altered a placeholder in none. The two failures were whole answers replaced by a garbage string (see below). Swapping placeholders for opaque tokens was tried and is not needed, so no placeholder protection is built.

A defect of the translation engine found by the same run: 8 of 572 logged answers, all for short lines with a name and an e-mail address, were the string `English, Українська, Français..` in place of a translation. The engine adapter refuses such an answer (DT-028). In 127 requests with numbers, a number was lost twice, and decimal and thousands separators were localised several times (`3.5` to `3,5`, `100,000` to `100 000`), which the numbers check treats as equal (DT-058).

Second, egress. On a network created as internal, whose only other member answers the translator calls, the translation completed with output identical to a run on an open network, and from inside the engine container name resolution and TCP connections to public addresses failed. On an open network the engine contacted one external host, `mobile.events.data.microsoft.com` on port 443, once per run. The capture cannot show the content of that call. DT-030 makes the internal network structural and the README names the host (DT-070).

Third, recovery. Three merged page ranges gave nearly the same output as the whole file (six of nine pages identical, three differing in line wrapping) at about twice the time, because every range pays the engine's start-up. A container killed during a range left no output and nothing to resume from. The engine's own cache lives inside the container and dies with it. So a PDF is one unit of recovery: a killed run restarts from the start, runs use `--ignore-cache`, and what makes the repeat cheap is our memo (DT-065). Page ranges are not used; the record notes that `--pages` returns untranslated pages around the range unless `--only-include-translated-page` is given.

The engine hands the translator command only the text of a string, on standard input, and sends requests concurrently, including repeated strings: in the nine-page run 154 requests held 144 distinct strings, and one string was asked for seven times. A bridged string is therefore identified by its text within its job, and equal strings asked for at the same time are served by one piece of work (DT-038). The improvement stage works inside the one pass, in the bridge call (DT-039).

The engine ends a translator command that runs too long. Its source gives the timeout as 60 seconds by default and 300 seconds at most; no run of ours has exercised it. The pipeline sets it to 300 seconds explicitly (DT-038 A5), DT-030 reads the value back from the running service, and A8 here observes the timeout and what the engine does when it fires. Every duration of the PDF path is derived from that one value in the deadlines module (DT-095).

Facts the record must carry because the implementation depends on them: the engine exits with code 0 on every failure that was tried, and with no translator selected it silently uses an external hosted model.

## Acceptance

A1. The system shall contain accepted record 0023 that passes the checker from DT-002 and names the engine, its exact version, the image digest and the matching source tag of the submodule. → command: `node tools/adr/check.mjs` exits 0 and lists 0023 as accepted

A2. When `tools/probes/pdf-engine/placeholders.sh` is run, the system shall translate the committed fixture through the engine with a logging translator in front of the pinned translation engine and print, per string, the placeholders sent and returned, the placeholder shapes seen, the answers that are no translation, and the numbers before and after; record 0023 shall state the counts, that placeholders of the shape `{vN}` need no protection, and the garbage answer, described as a list of language names with a pointer to the committed output file that holds it, with the exact source lines that caused it. → command: `tools/probes/pdf-engine/placeholders.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0023 placeholder-result,garbage-answer,number-mismatches` reports no difference

A3. When `tools/probes/pdf-engine/egress.sh` is run, the system shall run the engine with production settings on an internal network and, as a control, on an open one, with a packet capture in the engine's network namespace, and print for each the result of name resolution and TCP connections to public addresses, the hosts contacted, and whether the two outputs are identical; record 0023 shall name every external host seen on the open network and state what the capture cannot see. → command: `tools/probes/pdf-engine/egress.sh` exits 0, prints `internal: external_hosts=0 output=identical`, and `node tools/adr/check.mjs --compare-output 0023 egress-hosts` reports no difference

A4. When `tools/probes/pdf-engine/ranges.sh` is run, the system shall translate a nine-page file whole and as three merged ranges, print page counts, timings and a per-page text comparison, kill the container during the second range and list what the killed run left, and run one range twice with the engine's cache on and off; record 0023 shall state that a PDF is one unit of recovery, that runs use `--ignore-cache`, and why page ranges are not used. → command: `tools/probes/pdf-engine/ranges.sh` exits 0, and `node tools/adr/check.mjs --require 0023 unit-of-recovery,engine-cache,page-ranges-rejected` exits 0

A5. The system shall state in record 0023 the observed behaviour on a zero-byte file, a file that is no PDF, a truncated file and a password-protected file (exit code and message for each), and the default translator the engine uses when none is selected. → command: `tools/probes/pdf-engine/bad-input.sh` exits 0, and `node tools/adr/check.mjs --compare-output 0023` reports no difference

A6. The system shall word the licence section of record 0023 as follows: the component runs unmodified in its own container and is reached over a process boundary, we believe this is aggregation, and this is not legal advice; the section shall state that the scan-capable alternative depends on a copyleft library too, and shall claim test coverage only for the version embedded in the pinned image. → command: `node tools/adr/check.mjs --require 0023 licence-wording,alternative-licence,version-scope` exits 0

A7. The system shall state in record 0023 that the memory figure quoted from the first runs was a cumulative counter and name the load test (DT-061) as the source of the limit, and shall describe engines the candidates mark as deprecated as deprecated, and an unsupported programming interface as unsupported. → command: `node tools/adr/check.mjs --require 0023 memory-caveat,wording-deprecated-unsupported` exits 0

A8. When `tools/probes/pdf-engine/identity.sh` is run, the system shall run the engine twice on the committed fixture with a logging translator and print what a translator command receives besides the text, how many requests were in flight at once, how many strings were requested more than once in a run, and whether the set of strings was the same in both runs, and shall then run it with a translator command that sleeps past the translator timeout and print the timeout in effect by default, the setting that raises it, the largest value the engine accepts, and what the engine does with a string whose command timed out; record 0023 shall state that a bridged string is identified by its text within its job, that improvement runs inside the bridge call in one pass, and those four timeout facts. → command: `tools/probes/pdf-engine/identity.sh` exits 0, and `node tools/adr/check.mjs --require 0023 string-identity,one-pass,translator-timeout` exits 0

## Test plan

The research report behind this ticket, with its sources, is kept under `docs/research/pdf/` and is listed with the rerun command of its probe by the research index (DT-002 A4). Before the files this ticket brings in are committed, the entry gate of DT-002 is run on them (`node tools/adr/entry-gate.mjs <paths>`, DT-002 A4), and its output is committed in `docs/decisions/DT-014.md`. Output of the runs that holds translated text, the logged answers among it, sits under `tools/probes/pdf-engine/samples/`, which this ticket lists in `docs/sample-paths/DT-014.json`.

Each script pulls the engine image by digest, records every container id it starts and stops containers by that id. Fixtures are small PDFs made for this repository and committed with the scripts. The probe folder holds the five scripts and one `run.sh` that runs them all, which is the Reproduce command of the record.

The packet capture in A3 runs in a sidecar that shares the engine's network namespace.

Every container, network and volume a script creates is recorded by id at creation and removed by that id at exit; nothing is pruned.

Mutation for A3: create the probe network without the internal flag; the script prints an external host and exits non-zero.

Mutation for A4: skip the merge of the third range; the page count comparison goes red.

Mutation for A8: leave the sleeping translator command out of `identity.sh`; the script exits non-zero because the four timeout rows are missing from its output.

Not covered by these runs, and stated in the record under Not tested: other language pairs and other versions of the translation engine, placeholder shapes other than `{vN}`, a kill during the final save of the PDF, and what the telemetry call carries on an open network.

## Must not

Modify the engine's code. Publish an image that contains it. Import it as a library into our process.

## Out of scope

The engine service (DT-030), the runner (DT-059), the bridge (DT-038), the end-to-end path (DT-039), recovery and large documents (DT-065). Scanned documents: the first version rejects them (DT-054).

## Open questions

- Image by digest or build from the submodule source. Default: image by digest, because the engine's own build is not reproducible (unpinned dependencies, a download during build); the submodule pins the matching source for audit and licence, and nothing at build or run time reads it. A reproducible upstream build would change it.
- Whether the largest translator timeout the engine accepts is the 300 seconds its source states. Default: yes, and the improvement of a flagged string gets a wall-clock budget of 140 seconds inside it (DT-038 A6), enough for one model call with its retry; a string that cannot be improved in that time is answered with its machine translation and stays flagged. If A8 observes a smaller maximum, the budget shrinks by the same amount through the deadlines module, and below the time of one model call the README says that PDF blocks are checked and not improved.
