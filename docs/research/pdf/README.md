# Layout-preserving PDF translation: what the engine does, measured

Date of the runs: 2026-12-11. The engine is pdf2zh-next 2.10.2 with BabelDOC 0.7.1, run from the image `awwaawwa/pdfmathtranslate-next@sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453`. The translation engine behind it is LibreTranslate v1.10.0, image `libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2`, English to Ukrainian. Every figure below comes from the probes in `tools/probes/pdf-engine/` and is committed in `tools/probes/pdf-engine/output/`. Translation quality is out of scope: the probes look at what the engine sends, what comes back, what it contacts and how it fails.

Run everything with `tools/probes/pdf-engine/run.sh`, or one probe with the script named below. A full run took about 55 minutes on a loaded laptop and takes about half an hour on an idle machine. All counts below are for the committed synthetic fixtures (nine pages in two columns with formulas, numbers and a table), so they describe the engine on that input and are not bounds.

## Conclusions

The engine can be driven as an unmodified container with its command translator. Its only input from us is one text on standard input per call, and the only answer it needs is one text on standard output.

The `{vN}` placeholders the engine puts into the strings it sends need no protection on our side: on the fixture all 55 came back intact. Numbers do change on the way (localised separators), and one answer in the fixture run was no translation at all, so the bridge must check answers instead of trusting them.

On an internal network the engine contacts nothing outside and its output is identical to the run on an open network. The engine exits with code 0 on every failure we tried, so success must be decided by the presence of an output file.

A PDF is one unit of recovery: a run killed in the middle leaves no output file, and the engine's own cache is not a reliable way to resume. Page ranges translate and merge into a file with the right page count, but the merged ranges had matching text on the committed fixture and different text on a longer real paper, they are not faster (206.9 s against 203.1 s) and they give no recovery that a whole-file retry does not.

## Placeholders, numbers and the answer that is no translation

Script: `placeholders.sh`. Output: `output/placeholders.txt`, per string in `output/placeholders-rows.txt`, answers in `samples/placeholders/requests.jsonl`.

The fixture has 9 pages; the output has 9 pages and no `{vN}` text left. The engine sent 195 requests, 49 of them with placeholders (55 occurrences). All 49 came back with their placeholders, 55 occurrences returned, and every placeholder has the shape `{vN}`.

One answer is a list of language names instead of a translation. The source is a line made of two organisation names and two example addresses (`output/placeholders.txt`, section `garbage-answer`, `count=1`). In our trials only standalone lines that start with a "Google ..." organisation name followed by an address triggered it; invented names and organisations alone did not, so the trigger is a property of the translator's model and not of the layout.

Of 158 requests that contain numbers, 93 differ when compared character by character and 25 still differ after separators are normalised. The first figure is localisation, the second includes real loss or change and is what a check should flag.

A longer real paper behaves worse than this fixture: it showed requests whose placeholders did not come back and more answers of the language-list kind. The fixture counts above are therefore a floor, not a typical value.

## Network use

Script: `egress.sh`. Output: `output/egress.txt`, captures in `output/egress-capture-*.jsonl`.

The probe runs the engine with the production settings on a network created as internal, and as a control on an open one, with a capture inside the engine's network namespace. The result is `internal: external_hosts=0 output=identical`. On the internal network name resolution and TCP connections to public addresses fail (`output/egress-netcheck-internal.txt`), and the translator and engine reach each other.

On the open network the engine contacted one external host, `mobile.events.data.microsoft.com`, and the output file was identical. On the internal network the same lookup failed and nothing else was attempted.

The capture sees only the engine container's namespace, only during these two runs, and only for this input. It cannot see traffic from other containers, a different input that triggers a model download, or a connection made after the capture stopped.

## Page ranges, recovery and the engine cache

Script: `ranges.sh`. Output: `output/ranges.txt`.

Translated whole, the nine pages took 203.1 s. Three ranges of three pages took 91.6, 56.5 and 58.8 s, 206.9 s in total. The merged ranges have 9 pages and the text of 9 of 9 pages matched the whole run (`text_differing_pages=0`). Ranges are therefore possible, and not faster.

The probe now fails (exit code 1) when the page count matches but the text of any page differs after whitespace is normalised, and prints `text_differing_pages=N`. It used to pass on the page count alone, which was a false green on the longer real paper.

On the fixture the equality is a property of this small file: on a longer real paper the merged ranges had the same page count as the whole run but the text of most pages differed (we did not establish why). Its figures are from a run outside the committed output and are not quoted. A merged range output is a different translation, not the same one.

Without `--only-include-translated-page` a range run returns all 9 pages of the input and translates only the 3 of the range; the other 6 stay in the source language.

A run killed during the second range (10 strings had been sent when the container was killed) leaves `engine.log` and `requests.jsonl` and no output file. Nothing the engine writes can be resumed from.

The engine cache is keyed by container state: the same range run twice in one container sent 66 strings the first time and 3 the second; with `--ignore-cache` it sent 69; in a fresh container it sent 66 again. Production runs use `--ignore-cache`, and a retry in a new container starts from nothing. `output/ranges.txt` carries one timing line per run, so a rerun differs in those numbers, and the page-level rows are what a rerun must reproduce.

## Broken input

Script: `bad-input.sh`. Output: `output/bad-input.txt`.

| Input | Exit code | Output files | Message |
|---|---|---|---|
| zero bytes | 0 | 0 | `Cannot open empty file` |
| not a PDF | 0 | 0 | `Failed to open file ... as type pdf` |
| truncated | 0 | 0 | `PDFError: object ID 13 0 not found` |
| user password | 0 | 0 | `document closed or encrypted` |
| owner password only | 0 | 2 | none, translated normally |

With no translation engine selected the engine silently uses `SiliconFlowFree`, a hosted free service, and prints `using SiliconFlow Free`. On an internal network that run produced no output. The engine must always be started with the command translator selected explicitly.

## What the translator command receives

Script: `identity.sh`. Output: `output/identity.txt`, logged strings in `samples/identity/`.

A translator command receives the text on standard input and nothing else: no extra arguments, one argument vector, no environment names beyond the shell's and the terminal width we set. A string has no identifier; within one job it is identified by its text. Two runs on the same file sent the same set of 16 distinct strings (19 requests, 2 strings asked for more than once, at most 3 times for one string), with up to 8 requests in flight at once.

With a command that sleeps past the timeout: the engine's own setting is 60 s by default, read from the running engine (`clitranslator_timeout`, default 60, allowed 1 to 300). The probe's own observation is the last one-second progress tick of a timed-out call, 60 s after its start in the committed run (an earlier run saw 59 s: the tick is a lower bound of the setting, so the engine's value, 60 s, is the one to quote). Each string was attempted 3 times, the engine exited with code 0, produced its output file, and kept the source text for the strings that timed out. The setting that raises it is `--clitranslator-timeout`: with 90 s a call of 65 s was answered once, in one attempt. The largest accepted value is 300; 301 is refused with `Input should be less than or equal to 300`.

## Candidates

Only the first row of this table was run by the probes of this repository. The other rows are an earlier survey: observations of other people's runs and of project pages, not reproduced here. The same-file comparison of the candidates (a report, a two-column paper, tables, a scan) was not run, so no candidate is ranked against another on measurements.

| Project | Licence | Custom translator without a fork | Notes |
|---|---|---|---|
| [pdf2zh-next](https://github.com/PDFMathTranslate-next/PDFMathTranslate-next) | AGPL-3.0 | yes, through the command translator | one active maintainer; no OCR for scans |
| [BabelDOC](https://github.com/funstory-ai/BabelDOC) | AGPL-3.0 | its own command line takes only OpenAI-compatible endpoints | the engine library of pdf2zh-next |
| [pdf2zh 1.x](https://github.com/PDFMathTranslate/PDFMathTranslate) | AGPL-3.0 | only through an OpenAI-compatible endpoint | last release 2025-07 |
| [jctots/pdf-translate](https://github.com/jctots/pdf-translate) | MIT | yes, any HTTP service with the LibreTranslate request shape | one author; the only candidate that produced a visibly translated scan |
| [LibreTranslate file translation](https://github.com/LibreTranslate/LibreTranslate) | AGPL-3.0 | it is the translator itself | blank areas where Cyrillic was missing |

## Licence notes

This is not legal advice. The component runs unmodified in its own container and is reached over a process boundary (a command line and a file), and we believe that is aggregation. The AGPL-3.0 [section 5](https://www.gnu.org/licenses/agpl-3.0.html) says a covered work in an aggregate does not make the licence apply to the other parts, and the [FSF FAQ](https://www.gnu.org/licenses/gpl-faq.html) treats pipes, sockets and command-line arguments as normally separate programs.

The scan-capable alternative has a copyleft dependency of its own: pdf-translate requires PyMuPDF (`pymupdf>=1.24.0`, AGPL), so choosing it does not avoid the licence question.

Test coverage claimed here is for the version embedded in the pinned image only (pdf2zh-next 2.10.2, BabelDOC 0.7.1). Other versions are not covered.

## Memory

A peak of about 1.4 GB for the engine was quoted from the first survey runs. It came from a cumulative container counter, so it is an upper bound and not a measured limit. The limit has to come from a load test of the pipeline, which is not part of these probes.

## Wording

The BabelDOC README says its Python interface is not supported for direct use, so we describe it as unsupported and do not call it. We did not find a deprecation notice in the candidates we read, so nothing here is called deprecated.

## Not tested

The same-file comparison of candidates on a report, a two-column paper, tables and a scan has no probe here. Scanned input was not run through the engine in these probes. Translation quality and glossary behaviour were not examined. Only English to Ukrainian was run. Documents above 15 pages, encrypted files with a user password that we know, and PDFs with embedded forms were not run. The engine's behaviour with a different version of the translator image was not run. Also not tested: the content of the call to the telemetry host and a kill during the final save of the PDF.

## Sources

The pdf2zh-next, BabelDOC, pdf2zh, pdf-translate and LibreTranslate repositories linked above, [PyPI pdf2zh-next](https://pypi.org/project/pdf2zh-next/), [PyPI BabelDOC](https://pypi.org/project/BabelDOC/), [Docker Hub awwaawwa/pdfmathtranslate-next](https://hub.docker.com/r/awwaawwa/pdfmathtranslate-next), the [GNU GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html), the [AGPL-3.0 text](https://www.gnu.org/licenses/agpl-3.0.html), the probe output in `tools/probes/pdf-engine/output/`, and the engine source inside the pinned image (`clitranslator.py` for the retry and the timeout, `translate_engine_model.py` for the setting and its limits).
