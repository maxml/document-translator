# Machine translation engine for document translation

Scope: choosing a deterministic machine translation engine for a service that translates PDFs and Markdown transcripts of videos from English into Ukrainian, German and other languages, and how requests to it are memoized. A language model improves the machine translation output later in the pipeline, so the engine itself is deliberately not a language model. Sources with fetch dates are in [sources.md](sources.md). Date of the runs: 2026-12-11.

## Conclusions

- Primary engine: LibreTranslate, self-hosted as one more container. It needs no account or key, offers `/translate` (text or HTML), `/translate_file` and `/health`, and its output was identical across repeated calls and across two separate container starts in every run made. The choice is an engineering argument (a ready server, a health endpoint, an actively maintained project). It makes no claim about translation quality between the self-hosted engines, which were compared on four passages only.
- The browser-engine based translator (Bergamot with the Firefox models) was somewhat faster (median first call 0.9 s against 1.4 s) and kept the HTML table better on this small sample. It has no ready server image and its repository has seen no push since 2024-05-12. A larger sample on which it keeps tables and numbers better would reopen the choice.
- All three self-hosted engines made visible mistakes in Ukrainian: product names translated, numbers and units altered, table cells translated without context. A deterministic check and a model-assisted improvement stage have to catch these.
- Markdown must not be sent to LibreTranslate as plain text: in text mode it destroyed the table separator and inserted unrelated text. HTML mode kept tags, links and code spans intact.
- Inside one document there is little to deduplicate (see the duplicate-block count below), so memoization pays off on retries, restarts and re-translation after edits, not inside a single pass.
- No hosted service takes a video link and returns a translated document, and the document translation APIs return a finished file, which leaves no place for a retry per unit, a ledger or an improvement stage.

## What was run

All commands run from the repository root. The probe starts the LibreTranslate container, records its id, and stops it by that id on exit. Bergamot and OPUS-MT run in virtual environments created in a scratch folder.

| Command | What it does | Output |
|---|---|---|
| `tools/probes/translation-engines/run.sh` | translates the four committed passages (prose, a Markdown fragment as text and as HTML, numbers and product names) into Ukrainian and German with three engines, twice each, compares the run with the committed outputs and exits 1 on a difference; `--update` replaces the committed files | `tools/probes/translation-engines/samples/out-<engine>.json`, `tools/probes/translation-engines/output/results.tsv` |
| `python3 tools/probes/translation-engines/summarize.py --passages tools/probes/translation-engines/samples/passages.json --samples tools/probes/translation-engines/samples --check tools/probes/translation-engines/output/results.tsv` | recomputes the table from the committed outputs and compares every column except the timing | exit 0 when equal, 1 on any difference |
| `tools/probes/memo-duplicates/run.sh` | counts duplicate blocks in the committed sample documents | `tools/probes/memo-duplicates/output/results.tsv` |

Pinned inputs: the LibreTranslate image `libretranslate/libretranslate@sha256:6cf78d417741c979a12ba4f9731284b1e66066dc090c8c810174a442e0926ba2` (v1.10.0) with the languages `en,uk,de` loaded, the Bergamot wheel 0.4.5 with the Firefox models en-uk 2.2 and en-de 2.1 (file hashes in `bergamot-models.json`), and OPUS-MT `Helsinki-NLP/opus-mt-en-uk` and `opus-mt-en-de` through `transformers` 5.20.2 with CPU torch 2.14.1 and beam size 4. The hash of the LibreTranslate model files in the container is recorded in `engine_info.models_sha256` of its output file.

A strict check is used for numbers and names: an item counts as changed when it does not occur verbatim in the output. A number written in the local convention (2,4 instead of 2.4 in German) is therefore listed as changed, and the list is for a reader to judge.

## Results

Two calls per passage and target. Timings come from a laptop under load from other work (load average 17 to 25 during the runs), so they are orders of magnitude only.

| Engine | Same output on both calls | Same output in a second, separate run | Time of the first call per passage, observed range | Markup in text mode | Markup in HTML mode |
|---|---|---|---|---|---|
| LibreTranslate 1.10.0 | 8 of 8 | 8 of 8 | 0.7 to 6.9 s | table separator destroyed, unrelated text inserted | tags, link and code kept; header cells translated without context |
| Bergamot, Firefox models | 8 of 8 | 8 of 8 | 0.12 to 2.8 s | link text separated from its URL, a flag inside a code span translated, separator shortened | tags and code kept; spaces around code lost |
| OPUS-MT, CPU, beam 4 | 6 of 6 | 6 of 6 | 2.1 to 17.5 s | Markdown block broken (table lost, repeated dashes) | not run, the model takes plain text |

The second call to LibreTranslate often returned in about 3 ms, which points to a cache inside the server, so identical outputs on two calls in one container say less than identical outputs across two container starts. The second run therefore started a fresh LibreTranslate container (Bergamot and OPUS-MT start no container, they run in virtual environments) and compared the output text of every result with the first run: 8 of 8 for LibreTranslate, 8 of 8 for Bergamot, 6 of 6 for OPUS-MT, with the same image digest, the same model files and the same input. This is the scope of the determinism claim: it was observed in the runs made on one machine, and it is not a guarantee for other hardware, other image digests or other model files. Memoization must store what the engine returned and must not rely on determinism for correctness. `run.sh` repeats this comparison: it reports a difference in any output text, error state or engine information field (image digest, image id, model files hash) and exits 1.

The time columns are the first call of each passage after the model was loaded. The probe loads each model before the timer starts: Bergamot took 3.5 s (Ukrainian) and 0.5 s (German) to load and OPUS-MT 94 s and 101 s, once per target language. The second call took 0.22 to 1.4 s for Bergamot and 2.0 to 19.6 s for OPUS-MT; the second call to LibreTranslate is partly a cache hit and is not a translation time. The re-run ran under a load average of 36 to 40, so these are orders of magnitude.

Results in which a number or a name did not survive verbatim (LibreTranslate and Bergamot gave 8 results each, four passages in two languages; OPUS-MT gave 6 because it does not take HTML):

| Engine | Results with a changed number | Results with a changed name or markup item |
|---|---|---|
| LibreTranslate | 2 of 8 | 3 of 8 |
| Bergamot | 2 of 8 | 2 of 8 |
| OPUS-MT | 4 of 6 | 3 of 6 |

Real defects seen, beyond locale conversion of numbers:

- Numbers and units: 512 MB became "512 Mb" (LibreTranslate, Ukrainian); the thousands separator in 1,250 was kept English-style by Bergamot, and OPUS-MT dropped a digit ("250 requests") and turned "port 3000" into "port 3000 seconds". Owners: the accepted-translation check (DT-058) and the improvement stage (DT-080).
- Product names: "Raspberry Pi 5" became a translated phrase in LibreTranslate Ukrainian output; OPUS-MT declined "Grafana" as a noun. Owners: the system glossary (DT-096) and the improvement stage (DT-080).
- Table cells without context: in HTML mode LibreTranslate rendered the header cells "Option", "Default" and "Meaning" as unrelated words in Ukrainian and "Default" as the German word for a failure ("Ausfall"). Owner: the splitting of documents into units and their context (DT-012, DT-023).
- Markdown tables in plain-text mode: LibreTranslate and OPUS-MT broke the table, Bergamot lost the separator row in both targets, and LibreTranslate also changed the package name inside a code span in Ukrainian. Owner: the internal document structure that decides what text is sent and in which format (DT-027, DT-023).

## Duplicate blocks

`tools/probes/memo-duplicates/run.sh` splits each committed sample document into blocks (heading, paragraph, list item, table cell, caption line), normalizes each block the way the memo key does (Unicode NFC, LF line ends, trimmed, inner whitespace untouched, case-sensitive) and counts blocks that repeat an earlier block of the same document. The two sample documents were written for the probe with ordinary repetition in them (a repeated note under three settings, spoken sign-offs in a transcript): 7 duplicate blocks out of 74, of which 4 are 25 characters or longer, and 10.7 percent of the characters. These numbers describe the samples, not documents in general. Run on the 101 Markdown files of `docs/backlog` the same command reports 549 duplicate blocks out of 4,665, almost all of them table cells in the index tables, with 0.3 percent of the characters. A duplicate-block count says how many requests an exact-match memo would have answered inside one document. It does not measure the benefit of memoization, which is measured in the kill-and-restart run (DT-047).

Reproduce the second figure with `tools/probes/memo-duplicates/run.sh docs/backlog` (the run without arguments counts the committed samples, compares the count with `output/results.tsv` and exits 1 on a difference; `--update` replaces the committed file).

## Options compared

Quota figures come from vendor pages fetched on 2026-12-10. "Not confirmed" means the page could not be opened or does not say. Only the self-hosted engines were run.

| Option | Free quota | Account | Ukrainian | Markup | Glossary | Whole documents | Licence |
|---|---|---|---|---|---|---|---|
| LibreTranslate 1.10.0, self-hosted | none needed | none | yes, en-uk model loaded | `format=html` kept tags and links in the runs | not seen in `--help` | `/translate_file` accepts txt, odt, odp, docx, pptx, epub, html, srt, pdf | AGPL-3.0; a separate container with unmodified code |
| Argos Translate, library | none needed | none | en-uk package 1.4 | text only | no | no | MIT |
| Bergamot with Firefox models, Python wheel | none needed | none | en-uk model 2.2 | HTML mode kept tags and code | no | no | MPL-2.0; no server image provided |
| OPUS-MT en-uk via transformers | none needed | none | yes | text only | no | no | model card apache-2.0 |
| NLLB-200 | none needed | none | yes | text only | no | no | weights CC-BY-NC-4.0, excluded |
| DeepL API | free plan limits exist; free keys for new users not confirmed | key | yes, with glossaries and tag handling | `tag_handling` html or xml | yes | file upload including Markdown and PDF, no URL input | commercial |
| Google Cloud Translation | 500,000 characters per month, then $20 per million | cloud project with billing; card requirement not confirmed | yes | `text/html` | glossaries in the advanced edition | DOC, DOCX, PDF, PPT, XLS at $0.08 per page | commercial |
| Azure Translator | F0: 2 million characters per month | Azure account; card requirement not confirmed | not confirmed from a primary source | `textType=html`, `notranslate` class | dynamic dictionary mentioned | batch needs Blob storage | commercial |
| Amazon Translate | 2 million characters per month for 12 months, then $15 per million | AWS account | not confirmed | not confirmed | not confirmed | not confirmed | commercial |
| MyMemory | 5,000 characters per day anonymous, 50,000 with an email | none | yes | not tested here | no | no | hosted, terms not reviewed |
| Lara Translate | free API 10K characters per month | account | not confirmed | not tested | listed in the docs, free API coverage not confirmed | file translation listed | commercial |
| Lingva instances | none published | none | via Google scraping | not tested | no | no | scrapes Google Translate; the public instance returned HTTP 403 on all 12 requests |

The hosted engine for the fallback is a candidate that was not run: it needs an account or a paid key, and no account was created for this research. Document translation APIs (DeepL, Google, Azure) do support glossaries; they were not chosen because the brief requires our own pipeline with a retry per unit and a ledger, which a service that returns a finished file does not allow. The cloud free tier of Azure states two limits that are independent of each other: 2 million characters per month on the pricing page, and 2 million characters per hour on the service limits page. They are two limits and are quoted as two limits.

Behaviour after a quota is used up, from the vendor pages: DeepL answers 456 and says not to retry it; Google and Amazon bill beyond the free amount ($20 and $15 per million characters); the behaviour of Azure F0 at exhaustion was not confirmed.

## Request limits that shape the unit size

| Service | Limit |
|---|---|
| Google | recommended maximum 5K characters per request |
| Azure | 50,000 characters per request, 1,000 array elements |
| Amazon | 10,000 bytes for a synchronous text request |
| DeepL | 128 KiB per request |
| MyMemory | 500 bytes per query |
| LibreTranslate | no character limit by default (`charLimit` is -1), configurable |

A document block (heading, paragraph, list item, table cell) is the natural unit, and a sentence is never split. LibreTranslate splits sentences itself, so it translates them without the neighbouring sentences as context.

## Footprint of the LibreTranslate container

Image 660 MB. With the three languages loaded the container needed 111 s to become healthy in the first run and 227 s in the second (the machine was busier), because the language models are downloaded at start; baking them into the image removes that wait.

## Where model-assisted post-editing helps

Post-editing machine translation with a language model can improve it, and it needs guards. A study of GPT-4 post-editing reports that it "could produce hallucinated edits, thereby urging caution". A terminology study reports that refinement "can further improve terminology recall". Document-level neural translation is reported to still struggle with "context consistency, tense, and pronoun resolution". Terminology, numbers, markup and placeholders are better enforced by deterministic validators that the improvement stage calls as tools than by prompting alone. Links are in [sources.md](sources.md).

## Sources

Every page used, with its fetch date and what the report takes from it, is listed in [sources.md](sources.md).

## What would make us revisit

A larger sample on which Bergamot (or another engine) keeps tables and numbers better than LibreTranslate, a licence or maintenance change in LibreTranslate, or a hosted engine whose use is approved with a key.

## Limits of this research

- Four passages, no translation quality metric and no second judge: the comparison between engines is a reading of the outputs, not a measurement of quality.
- Latencies were measured under load from other work.
- The determinism observation covers one machine, one image digest, one set of model files and one input set.
- No hosted engine was run. The legal consequences of the AGPL-3.0 licence for a separate container were not assessed here.
