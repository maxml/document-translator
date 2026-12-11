---
status: accepted
deciders: the project author
date: 2026-12-11
confidence: medium
---

# 0016 Translation engine: a self-hosted machine translation server, not the LLM

## Context and problem statement

The product translates PDFs and Markdown transcripts of videos from English into Ukrainian, German and others, and it needs an engine that produces the draft translation. The comparison behind this record is small: four passages (prose; a Markdown fragment as text; the same fragment as HTML; numbers and product names), two targets (Ukrainian, German), three self-hosted engines, two calls each. It is a reading of the outputs, not a quality measurement; there is no quality metric and no second judge.

### Brief wording

The assessment brief's minimum product lists "Translates the content using an LLM". This record departs from that wording on purpose, as a declared trade-off.

### What we do

A deterministic machine translation engine (LibreTranslate, self-hosted in a separate container with unmodified code) produces the draft. A language model improves the draft later and answers in chat. Requests are memoized, and there is no translation memory (see ADR 0017).

### Reason

The engine returned the same output for the same input in the runs made, it costs a fraction of a model call, and a retry does not produce a different text. Sending a whole document through a chat model makes cost and latency scale with length. A model is used only where deterministic approaches fail. The LLM wording in the brief is therefore a declared trade-off. We also refused the video platform's own auto-translated caption track: it was refused with HTTP 429 three times out of three in our run (saved output: `../research/translation-engines/youtube-auto-translated-captions-429.txt`), which argues for running our own engine. The argument is in DECISIONS.md, section "YouTube's auto-translated captions are not used".

### Determinism scope

The same image digest, the same model files and the same input gave the same output in the runs made, on one machine. This is no guarantee for other hardware, other digests or other model files. Memoization stores what the engine returned and does not rely on determinism (ADR 0017).

### Weaknesses with owners

- Numbers and units altered: 512 MB became 512 Mb; the thousands separator was kept English-style; OPUS-MT dropped a digit and attached "seconds" to a port number. Owners: DT-058 and DT-080.
- Product names translated: Raspberry Pi 5 in LibreTranslate Ukrainian output; Grafana in OPUS-MT. Owners: DT-096 and DT-080.
- Table cells translated without context: header cells in HTML mode, and one German rendering as the word for a failure. Owners: DT-012 and DT-023.
- Markdown tables broken in plain-text mode (all three engines: LibreTranslate and OPUS-MT destroyed the table, and Bergamot lost the separator row in both targets), and a package name inside a code span changed in Ukrainian. Owners: DT-027 and DT-023.

## Decision drivers

- The same input should give the same draft, and a retry should not produce a different text.
- Cost and latency should not grow with document length the way a chat model call does.
- A ready server with a health endpoint, from an actively maintained project, with no account or paid key.
- A licence that is acceptable for a separate container with unmodified code.
- Markdown structure (tables, links, code) should survive, inside our own pipeline with a retry per unit and a ledger.

## Considered options

- LibreTranslate self-hosted, version 1.10.0 (registry read 2026-12-10): AGPL-3.0; no account; `/translate` for text or HTML, `/translate_file` for txt, odt, odp, docx, pptx, epub, html, srt and pdf, and `/health`; image pinned by digest sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2; languages en, uk and de loaded; no character limit by default; image 660 MB; the language models are downloaded at start.
- Argos Translate library: MIT; text only; an en-uk package exists; not run.
- Bergamot with its published models through its wheel, version 0.4.5 (registry read 2026-12-10): MPL-2.0; no server image; repository last pushed 2024-05-12; models en-uk and en-de pinned by file hash in `bergamot-models.json`.
- OPUS-MT en-uk and en-de on CPU, beam size 4: model card apache-2.0; text only.
- NLLB-200: weights under CC-BY-NC-4.0, a non-commercial licence; excluded and not run.
- Hosted engines, none run: DeepL API, Google Cloud Translation, Azure Translator, Amazon Translate, MyMemory, Lara Translate and Lingva instances. No hosted service takes a video link and returns a translated document.

### Hosted candidate not run

A hosted engine is a candidate that was not run: it needs an account or a paid key, and no account was created. No hosted service was called. The hosted fallback is ticket DT-025.

### Document APIs

Document translation APIs (DeepL, Google Cloud Translation, Azure) do support glossaries. They were not chosen because the brief requires our own pipeline with a retry per unit and a ledger, which a service returning a finished file does not allow.

### Limits wording

The Azure free tier states two independent limits: 2 million characters per month (pricing page) and 2 million characters per hour (service limits page). They are two limits and are quoted as two limits. Google: 500,000 characters per month free, then $20 per million. Amazon: 2 million characters per month for 12 months, then $15 per million. DeepL answers 456 when the quota is used up and says not to retry it. The behaviour of Azure F0 at exhaustion was not confirmed. All of this comes from vendor pages fetched 2026-12-10.

## Decision outcome

Chosen option: LibreTranslate as the primary engine, one more container pinned by digest, because it is a ready server with a health endpoint from an actively maintained project, and it gave identical output across calls and across fresh container starts in the runs made.

The choice is an engineering argument and makes no claim about translation quality between the self-hosted engines. Markdown structure is sent in HTML mode, never in plain text. We would revisit the choice on a larger sample where Bergamot or another engine keeps tables and numbers better, on a licence or maintenance change in LibreTranslate, or on a hosted engine whose use is approved with a key. Out of scope here: the container (DT-028), the memo (DT-029) and the hosted fallback (DT-025).

### Consequences

- Good, the draft is repeatable: a retry or a second container start gave the same text in the runs made.
- Good, one health endpoint and one HTTP interface cover the engine, and no account or key is needed.
- Bad, the project adds a 660 MB container whose language models are downloaded at start, and it was first healthy after 111 s and 227 s in two runs.
- Bad, numbers, product names and table header cells are sometimes altered, so the weaknesses above need their owner tickets.

### Measured rows for the choice

- Q1 LibreTranslate: output identical on both calls in 8 of 8 results.
- Q2 LibreTranslate: output identical across a second run in a fresh container in 8 of 8 results.
- Q3 OPUS-MT: 2.1 to 17.5 s for the first call of a passage after its model was loaded (median 3.2 s), slower than LibreTranslate at 0.7 to 6.9 s (median 1.4 s); loading the models took 94 and 101 s and is reported on its own.
- Q6 LibreTranslate: in HTML mode tags, link and code were kept.

### Measured rows against the choice

- Q3 Bergamot: 0.12 to 2.8 s for the first call of a passage after its model was loaded (median 0.9 s against 1.4 s for LibreTranslate); loading took 3.5 and 0.5 s.
- Q5 LibreTranslate: names or markup items not verbatim in 3 of 8 results, against 2 of 8 for Bergamot.
- Q6 LibreTranslate: in text mode the table separator was destroyed and unrelated text was inserted.
- Q6 LibreTranslate: in HTML mode header cells were translated without context.

### Exposure to differences not measured

- D1: exposed (yes); ticket: DT-058
- D2: exposed (yes); ticket: DT-028
- D3: exposed (no); ticket: DT-025
- D4: exposed (yes); ticket: DT-015
- D5: exposed (no); ticket: DT-015

## Pros and cons of the options

### LibreTranslate self-hosted

- Good, it is a ready server with a health endpoint, text and HTML modes, and file translation endpoints, from an actively maintained project.
- Bad, it is AGPL-3.0, accepted only for a separate container with unmodified code, and its models are downloaded at start.
- Bad, in the small sample it altered numbers in 2 of 8 results and names or markup items in 3 of 8.

### Argos Translate library

- Good, it is MIT licensed and an en-uk package exists.
- Bad, it handles text only, ships no server, and was not run, so its Ukrainian quality is unknown.
- Rejected because: it would need our own server around it and handles no HTML, and no run supports it.

### Bergamot

- Good, it was somewhat faster, at 0.12 to 2.8 s for the first call of a passage after loading (median 0.9 s against 1.4 s for LibreTranslate) in the runs made.
- Good, in HTML mode it kept the table better on the small sample.
- Bad, there is no server image, the repository was last pushed 2024-05-12, and in text mode it separated link text from its URL and translated a flag in a code span.
- Rejected because: we would have to build and maintain a server around it, and the small sample is not enough to prefer it on output.

### OPUS-MT

- Good, the model card is apache-2.0 and it runs on CPU with identical output on every repeat in the runs made.
- Bad, it is text only, took 2.1 to 17.5 s for the first call of a passage after loading (its models took 94 and 101 s to load), and broke the Markdown block (table lost, repeated dashes).
- Bad, numbers were not verbatim in 4 of 6 results and names in 3 of 6.
- Rejected because: it is the slowest, it has no HTML mode and no server, and it had the most altered numbers in the runs made.

### NLLB-200

- Good, it covers many languages.
- Bad, the weights are CC-BY-NC-4.0, a non-commercial licence, and it was not run.
- Rejected because: the licence excludes it before any test.

### Hosted engines

- Good, several offer glossaries and tag handling, and document upload.
- Bad, they need an account or a paid key, none was run, and the public Lingva instance returned HTTP 403 on all 12 requests.
- Rejected because: no account was created and a service returning a finished file does not fit our retry and ledger pipeline; the hosted fallback stays in DT-025.

## Questions asked and results

| Question | Option | Result | Output |
| --- | --- | --- | --- |
| Q1 same output on both calls | LibreTranslate | 8 of 8 | translation-engines/summary.tsv:libretranslate |
| Q1 same output on both calls | Bergamot | 8 of 8 | translation-engines/summary.tsv:bergamot |
| Q1 same output on both calls | OPUS-MT | 6 of 6 | translation-engines/summary.tsv:opus-mt |
| Q2 same output in a second run | LibreTranslate (second run in a fresh container) | 8 of 8 | translation-engines/summary.tsv:libretranslate |
| Q2 same output in a second run | Bergamot (second run, no container) | 8 of 8 | translation-engines/summary.tsv:bergamot |
| Q2 same output in a second run | OPUS-MT (second run, no container) | 6 of 6 | translation-engines/summary.tsv:opus-mt |
| Q3 time per passage, first call | LibreTranslate | 0.734 to 6.949 s | translation-engines/summary.tsv:libretranslate |
| Q3 time per passage, first call | Bergamot | 0.116 to 2.832 s | translation-engines/summary.tsv:bergamot |
| Q3 time per passage, first call | OPUS-MT | 2.058 to 17.522 s | translation-engines/summary.tsv:opus-mt |
| Q3b time per passage, second call | LibreTranslate | 0.002 to 1.847 s, partly cache hits | translation-engines/summary.tsv:libretranslate |
| Q3b time per passage, second call | Bergamot | 0.218 to 1.446 s | translation-engines/summary.tsv:bergamot |
| Q3b time per passage, second call | OPUS-MT | 2.02 to 19.601 s | translation-engines/summary.tsv:opus-mt |
| Q3c model load, once per target language | Bergamot | 0.495 and 3.549 s | translation-engines/summary.tsv:bergamot |
| Q3c model load, once per target language | OPUS-MT | 94.377 and 100.832 s | translation-engines/summary.tsv:opus-mt |
| Q4 numbers not verbatim | LibreTranslate | 2 of 8 | translation-engines/summary.tsv:libretranslate |
| Q4 numbers not verbatim | Bergamot | 2 of 8 | translation-engines/summary.tsv:bergamot |
| Q4 numbers not verbatim | OPUS-MT | 4 of 6 | translation-engines/summary.tsv:opus-mt |
| Q5 names or markup items not verbatim | LibreTranslate | 3 of 8 | translation-engines/summary.tsv:libretranslate |
| Q5 names or markup items not verbatim | Bergamot | 2 of 8 | translation-engines/summary.tsv:bergamot |
| Q5 names or markup items not verbatim | OPUS-MT | 3 of 6 | translation-engines/summary.tsv:opus-mt |
| Q6 markup handling | LibreTranslate | Text mode destroyed the table separator and inserted unrelated text; HTML mode kept tags, link and code but translated header cells without context | no number quoted |
| Q6 markup handling | Bergamot | Text mode separated link text from its URL and translated a flag in a code span; HTML mode kept tags and code but lost spaces around code | no number quoted |
| Q6 markup handling | OPUS-MT | Broke the Markdown block (table lost, repeated dashes); takes no HTML, so it has 6 results instead of 8 | translation-engines/summary.tsv:opus-mt; translation-engines/summary.tsv:bergamot |

A strict check counts an item as changed when it does not occur verbatim in the output, so a number in the local convention (2,4 for 2.4 in German) is listed as changed; the list is for a reader to judge. The second call to LibreTranslate often came back in about 3 ms, which points to a cache inside the server, so equal outputs on two calls in one container say less than equal outputs across two container starts; the second run of LibreTranslate therefore started a fresh container (Bergamot and OPUS-MT run in virtual environments and start no container). The probe loads each model before the timer starts and records the load time on its own (Q3c), so the first call (Q3) and the second call (Q3b) of the other two engines are translation time; the second call of LibreTranslate is partly served from the server cache and says nothing about its translation time. Timings were taken on a laptop under heavy load from other work (load average 36 to 40 during the run), so they are orders of magnitude only.

## Not tested

- Any hosted engine: none was run and no hosted service was called.
- Argos Translate and NLLB-200: neither was run.
- Translation quality: there is no quality metric and no second judge, only a reading of the outputs.
- Other hardware, other image digests and other model files than the ones used.

## Known differences not measured

- D1: translation quality between the engines on a large sample; only four passages and two targets were read.
- D2: behaviour on long documents and at scale.
- D3: hosted engines, their quality, limits and behaviour at quota exhaustion.
- D4: the licence consequences of AGPL-3.0 beyond a separate container with unmodified code.
- D5: the Ukrainian quality of Argos Translate.

## Reproduce

The probe lives in `tools/probes/translation-engines`; run `tools/probes/translation-engines/run.sh`, which starts the container, records its id and stops the container by that id. A run writes only to a scratch folder, compares its outputs with the committed ones, exits 1 when a non-timing column of the table differs, and replaces the committed outputs and the table (from one run, latency included) only when called with `--update`; it removes the scratch folder it created on every exit. The committed results are in `tools/probes/translation-engines/output/results.tsv` and the committed outputs are `tools/probes/translation-engines/samples/out-libretranslate.json`, `out-bergamot.json` and `out-opus-mt.json` in the same samples directory. Check the results against the outputs with `python3 tools/probes/translation-engines/summarize.py --passages tools/probes/translation-engines/samples/passages.json --samples tools/probes/translation-engines/samples --check tools/probes/translation-engines/output/results.tsv`.

### Time per passage as quoted, first call

The same ranges as the Q3 rows of the results table, repeated here without the Output column so that the review test of the probe can read them line by line; the lines they come from are cited in the results table.

| Question | Option | Result |
| --- | --- | --- |
| Q3 time per passage, first call | LibreTranslate | 0.734 to 6.949 s |
| Q3 time per passage, first call | Bergamot | 0.116 to 2.832 s |
| Q3 time per passage, first call | OPUS-MT | 2.058 to 17.522 s |

## Links

- `../research/translation-engines/README.md`
- `../research/translation-engines/sources.md`
- `0017-request-memoization.md`
- `../../DECISIONS.md`
- Tickets DT-015, DT-028 (the container) and DT-025 (the hosted fallback)
