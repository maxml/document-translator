---
status: accepted
deciders: the project author
date: 2026-12-11
confidence: medium
---
# 0023 PDF engine: pdf2zh-next in its own container, driven through its command translator

## Context and problem statement

The minimum product is a PDF in and a translated PDF out with the layout kept.
DT-030 (service), DT-059 (runner), DT-038 (bridge), DT-039 (path) and DT-065 (recovery) depend on this record.
pdf2zh-next 2.10.2 (registry read 2026-12-11) is the latest release on the registry that day and is used in the pinned image.
The pinned image contains BabelDOC 0.7.1, while the registry's latest BabelDOC that day is 0.8.2, so the image does not hold the latest BabelDOC (registry read 2026-12-11).
The engine image is `awwaawwa/pdfmathtranslate-next@sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453`.
The matching source tag of the submodule is `v2.10.2` of the PDFMathTranslate-next repository, commit `07022b4d8585330c6b8413dd2cea9d203d1efb36` (tag read 2026-12-11; registry read 2026-12-11).
Translation uses LibreTranslate v1.10.0 (registry read 2026-12-11), English to Ukrainian.
The translation engine image is `libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2`.
The engine licence and the copyleft candidate licences found are AGPL-3.0, which DECISIONS.md accepts only for a component that runs unmodified in its own container (registry read 2026-12-11).
We must not modify the engine, publish an image containing it, or import it as a library into our process.
The engine exits with code 0 on every failure tried (Q10, Q12), and with no translator selected it silently uses a hosted model. Success is therefore decided by the presence of an output file, and the engine is always started with the command translator selected.
Translation quality is out of scope.

## Decision drivers

- Deliver a translated PDF while preserving the source layout.
- Keep our translator behind a process boundary without forking the PDF engine.
- Honour the licence limit: no modification, no published image containing the engine and no library import.
- Make output detection, timeout, retry and recovery behaviour explicit.
- Bound network egress and identify evidence that is missing before dependencies build on the choice.

## Considered options

- Option 1: pdf2zh-next 2.10.2 (registry read 2026-12-11) in a container, through its command translator; chosen and the only option the probes ran.
- Option 2: BabelDOC command line alone, latest 0.8.2 (registry read 2026-12-11); its own command line takes only OpenAI-compatible endpoints, it is the engine library of option 1, and it was not run. Rejected because a translator of ours could be plugged in only through an endpoint we would have to serve.
- Option 3: pdf2zh 1.x, latest 1.9.11 (registry read 2026-12-11); reachable only through an OpenAI-compatible endpoint and not run. Rejected because it has the same plug-in limit as option 2 and is an older line than option 1.
- Option 4: jctots/pdf-translate (MIT, one author) takes any HTTP service with the LibreTranslate request shape; an earlier survey saw it translate a scan visibly. It requires PyMuPDF (`pymupdf>=1.24.0`, AGPL), so it does not avoid the licence question and was not run here; it is not rejected on a measurement and remains the alternative to revisit for scans, which are out of scope for the first version (DT-054) (registry read 2026-12-11).
- Option 5: the translation engine's own file endpoint, LibreTranslate file translation; an earlier survey saw blank areas where Cyrillic glyphs were missing, and it was not run here. Rejected because that is a survey observation only and no run of ours supports a preference.
- Option 6: writing our own PDF handling; DECISIONS.md says PDF handling is not written here, and it was not run. Rejected because of that decision.
The probes ran option 1 only; options 2 to 6 were not run on the same files, namely a report, a two-column paper, tables and a scan. The table in the research report is an earlier survey.

## Decision outcome
Chosen option: pdf2zh-next 2.10.2 in its own container, driven through its command translator, because the command translator takes a translator of ours without a fork (Q4) (registry read 2026-12-11).
This is the deciding difference, and the other candidates were not run on the same files here.

### Consequences

- Good, our translator crosses a standard-input and standard-output process boundary without a fork, and the engine remains unmodified in its own container (Q4).
- Bad, exit code 0 does not establish success, a killed PDF must be retried from its start, and an open run makes one external telemetry call (Q6, Q8, Q10, Q12).

### Measured rows for the choice

- Q4 pdf2zh-next: the command translator accepted our translator without a fork.
- Q1 pdf2zh-next: 49 placeholder requests stayed intact, 0 were broken and 0 placeholders remained in the output.
- Q5 pdf2zh-next: the internal run had 0 external hosts and its output matched the open run.

### Measured rows against the choice

- Q7 pdf2zh-next: split ranges took 206.9 s against 203.1 s for the whole file.
- Q8 pdf2zh-next: the killed run exited 137 and left 0 output PDFs.
- Q10 pdf2zh-next: broken inputs could exit 0 without an output file.
- Q12 pdf2zh-next: a timed-out string can remain in source text after 3 attempts while the engine exits 0.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-030
- D2: exposed (no); ticket: DT-054
- D3: exposed (no); ticket: DT-070
- D4: exposed (yes); ticket: DT-028
- D5: exposed (yes); ticket: DT-065
- D6: exposed (yes); ticket: DT-061

### Unit of recovery
A PDF is one unit of recovery, and a killed run leaves no output and nothing to resume from (Q8). A retry restarts from the start, runs use `--ignore-cache`, and our own memo makes the repeat cheap (DT-065).

### Engine cache
The engine cache lives inside the container and dies with it (Q9). Production runs use `--ignore-cache`.

### Page ranges rejected
Page ranges are not used: they are not faster, taking 206.9 s against 203.1 s (Q7), and they give no recovery that a whole-file retry does not. A merged range output is a different translation of the file, not a reproduction of the whole run, because the whole-file text was not reproduced on a longer real paper. `--pages` without `--only-include-translated-page` returns untranslated pages around the range.

### String identity
A bridged string is identified by its text within its job, and strings with the same text asked for at the same time are served by one piece of work (DT-038). Requests are concurrent and repeated, and the string has no identifier beyond that text and job (Q11).

### One pass
The improvement stage runs inside the one pass of the bridge call (DT-039). The engine does not call again for that stage.

### Translator timeout
The engine default is 60 s, `--clitranslator-timeout` raises it, and 300 s is the largest accepted value (Q12). A timed-out string is attempted 3 times before the engine keeps its source text, exits with code 0 and produces its output file. The pipeline sets 300 s explicitly (DT-038) and reads it back from the running service (DT-030); durations of the PDF path derive from that one value (DT-095).

### Licence wording
The component runs unmodified in its own container and is reached over a process boundary. We believe this is aggregation; this is not legal advice.

### Alternative licence
The scan-capable alternative, jctots/pdf-translate, depends on a copyleft library too: PyMuPDF under AGPL. Its MIT code therefore does not avoid the licence question, so it remains an alternative to revisit for scans rather than a rejection based on a measurement (DT-054).

### Version scope
Test coverage is claimed only for the versions embedded in the pinned image, pdf2zh-next 2.10.2 with BabelDOC 0.7.1 (registry read 2026-12-11). Other versions are not covered.

### Memory caveat
The memory figure quoted from the first survey runs, about 1.4 GB, was a cumulative counter and is not a limit. The load test (DT-061) is the source of the limit.

### Wording deprecated unsupported
Engines the candidates mark as deprecated are described as deprecated, and an interface the project says is not supported for direct use, the BabelDOC Python interface, is described as unsupported. Nothing was found marked deprecated.

## Pros and cons of the options

### pdf2zh-next in a container through its command translator
- Good, it is the only option exercised by the committed probes on the fixture and broken inputs.
- Good, the command translator takes our translator without a fork and the internal run had 0 external hosts (Q4, Q5).
- Bad, its cache, source-text fallback on timeout and whole-PDF recovery require explicit pipeline handling (Q8, Q9, Q12).

### BabelDOC command line alone
- Good, it is the engine library already present inside the chosen image.
- Bad, its own command line takes only OpenAI-compatible endpoints, and it was not run here.
- Rejected because: a translator of ours could be plugged in only through an endpoint we would have to serve.

### pdf2zh older command line
- Good, it belongs to the pdf2zh family rather than requiring PDF handling to be written here.
- Bad, it is reachable only through an OpenAI-compatible endpoint, was not run and is an older line than option 1.
- Rejected because: it has the same plug-in limit as option 2 and an older line than option 1.

### jctots/pdf-translate
- Good, it takes any HTTP service with the LibreTranslate request shape.
- Good, an earlier survey saw it translate a scan visibly, so it remains the alternative to revisit for scans (DT-054).
- Bad, it was not run here and its PyMuPDF dependency is under AGPL, so it does not avoid the licence question.

### LibreTranslate file translation
- Good, it uses the translation engine's own file endpoint without selecting another PDF engine.
- Bad, an earlier survey saw blank areas where Cyrillic glyphs were missing, and no run of ours tested it.
- Rejected because: the blank-area observation came from an earlier survey only, and no run of ours supports a preference.

### Writing our own PDF handling
- Good, it would avoid integrating a third-party PDF engine.
- Bad, DECISIONS.md says PDF handling is not written here, and no probe run supports it.
- Rejected because: that standing decision forbids writing PDF handling here.

## Questions asked and results

| Question | Option | Result |
| --- | --- | --- |
| Q1 placeholders | pdf2zh-next | On the 9-page fixture, 195 requests were sent; 49 requests had placeholders, with 55 placeholder occurrences; 49 requests were intact and 0 broken; 55 occurrences were returned, every placeholder had the `{vN}` shape (55), 0 were left in the output, and the output had 9 pages. |
| Q2 numbers | pdf2zh-next | Of 158 requests with numbers, 93 differed character by character and 25 still differed after separators were normalised. |
| Q3 answer that is no translation | pdf2zh-next | 1 answer was a list of language names instead of a translation for `Google Research mara.quill@example.org Google Brain tomas.varga@example.org`; the answers are kept in `tools/probes/pdf-engine/samples/placeholders/requests.jsonl`, and the summary is in `output/placeholders.txt` section garbage-answer. |
| Q4 translator plug-in | pdf2zh-next | The command translator took our translator without a fork: text arrived on standard input with no extra arguments (1 argument vector, none), no environment names beyond the shell's and the terminal width we set (`COLUMNS`, `LC_CTYPE`, `LD_LIBRARY_PATH`, `PWD`, `TIKTOKEN_CACHE_DIR`), and the answer came from standard output. |
| Q5 egress, internal network | pdf2zh-next | The run reached 0 external hosts, with output identical to the open run; name resolution of example.com and huggingface.co failed, TCP to two public resolver addresses (ports 443 and 53) failed, the one failed lookup was `mobile.events.data.microsoft.com`, and there were 19 private connections. |
| Q6 egress, open network | pdf2zh-next | The run reached 1 external host, `mobile.events.data.microsoft.com`, port 443, once per run, with 19 private connections and output identical to the internal run. The capture saw only the engine container's namespace, only during these two runs and only this input; it could not see the content of the call, traffic from other containers, or a connection made after the capture stopped. |
| Q7 page ranges | pdf2zh-next | The whole file took 203.1 s for 9 pages; three ranges of three pages took 91.6 s, 56.5 s and 58.8 s, totalling 206.9 s. The merged output had 9 pages, and 9 of 9 pages matched in text (`identical_pages` 9, `text_differing_pages` 0). A longer real paper outside the committed output gave the same page count but different text on most pages; its figures are not committed and are not quoted. Without `--only-include-translated-page`, one range returned 9 pages, of which 3 were translated and 6 stayed in the source language. |
| Q8 killed run | pdf2zh-next | The container was killed during the second range after 10 strings had been sent; exit was 137, with 0 output PDFs and no result file; the files left were engine.log and requests.jsonl. |
| Q9 engine cache | pdf2zh-next | For the same one range of 3 pages, strings sent were 66 in the first run, 3 in the second run in the same container, 69 with `--ignore-cache`, and 66 in a fresh container. |
| Q10 zero-byte file | pdf2zh-next | Exit code was 0, with 0 output files and `Cannot open empty file`. |
| Q10 file that is no PDF | pdf2zh-next | Exit code was 0, with 0 output files and `Failed to open file ... as type pdf`. |
| Q10 truncated file | pdf2zh-next | Exit code was 0, with 0 output files and `PDFError: object ID 13 0 not found`. |
| Q10 password-protected file with user password | pdf2zh-next | Exit code was 0, with 0 output files and `document closed or encrypted`. |
| Q10 owner password only | pdf2zh-next | Exit code was 0, with 2 output files and no message; the file translated normally. |
| Q10 no translation engine selected | pdf2zh-next | The engine used SiliconFlowFree, a hosted free service, and printed `using SiliconFlow Free`; on the internal network it produced 0 output files and exit code 0. |
| Q11 string identity and concurrency | pdf2zh-next | Two runs on the 3-page fixture sent 19 requests each, covering 16 distinct strings; 2 strings were asked for more than once, at most 3 requests were made for one string, and up to 8 requests were in flight at once. Both runs had the same set of strings, with 0 only in the first and 0 only in the second. A string has no identifier and is identified by its text within its job. |
| Q12 translator timeout | pdf2zh-next | The running engine reported `clitranslator_timeout`, default 60 s, allowed 1 s to 300 s. The last one-second progress tick of a timed-out call was observed at 60 s after its start; an earlier run observed 59 s, a tick count is a lower bound of the setting, and the engine setting is 60 s. Each string was attempted 3 times; the engine exited with code 0, produced its output file and kept the source text for strings that timed out. With `--clitranslator-timeout` at 90 s, a call that slept 65 s was answered in 1 attempt. The largest accepted setting is 300 s, and 301 s is refused with `Input should be less than or equal to 300`. |

## Not tested

- Option 2 on the report, two-column paper, tables and scan.
- Option 3 on the report, two-column paper, tables and scan.
- Option 4 on the report, two-column paper, tables and scan.
- Option 5 on the report, two-column paper, tables and scan.
- Option 6 on the report, two-column paper, tables and scan.
- Scanned input.
- Translation quality.
- Glossary behaviour.
- Language pairs other than English to Ukrainian.
- Documents above 9 pages in the committed run.
- Placeholder shapes other than `{vN}`.

## Known differences not measured

- D1: The candidates were not run on the same files: a report, a two-column paper, tables and a scan.
- D2: Behaviour on scanned input.
- D3: What the telemetry call to the external host carries on an open network.
- D4: Other language pairs and other versions of the translation engine.
- D5: A kill during the final save of the PDF.
- D6: The memory limit under load.

## Reproduce

To repeat the committed probes, run `tools/probes/pdf-engine/run.sh` from the repository root; committed output is written under `tools/probes/pdf-engine/output/`.
A run takes about half an hour on an idle machine.
A version quoted in this record is written with the date it was read; registry versions use `registry read 2026-12-11`, and the source tag uses `tag read 2026-12-11`.

## Links

- Research report: `../research/pdf/README.md`.
- Probe notes: `../../tools/probes/pdf-engine/README.md`.
- Decision policy: `../../DECISIONS.md`.
- Tickets: DT-014, DT-030, DT-038, DT-039, DT-065.
