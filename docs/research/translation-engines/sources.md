# Sources for the translation engine research

Every page was opened on 2026-12-10 unless a row says otherwise. A row lists what the report takes from the page. Quotes are short and verbatim. "Not confirmed" in the report means the page could not be opened or does not say.

## Sources

The tables below list every page the report uses, grouped by what the page is about.

## Self-hosted engines

| Source | What the report takes from it |
|---|---|
| https://github.com/LibreTranslate/LibreTranslate and its releases page | AGPL-3.0; release v1.10.0 published 2026-11-24 |
| `libretranslate --help` inside the v1.10.0 image | flags `--char-limit`, `--batch-limit`, `--load-only`, `--translation-cache`, `--api-keys`, `--metrics`, `--threads` |
| https://pypi.org/pypi/libretranslate/json, https://pypi.org/pypi/argostranslate/json | libretranslate 1.10.0, argostranslate 1.11.0 |
| https://github.com/argosopentech/argos-translate, https://github.com/argosopentech/argospm-index | Argos Translate is MIT; the package index lists en-de 1.3 and en-uk 1.4 |
| https://github.com/browsermt/bergamot-translator, https://pypi.org/pypi/bergamot/json | MPL-2.0; last push 2024-05-12; PyPI wheel 0.4.5 for CPython 3.6 to 3.10; no server image |
| https://firefox.settings.services.mozilla.com/v1/buckets/main/collections/translations-models/records | model records en-uk 2.2 and en-de 2.1, with the sha256 of each file; pinned in `tools/probes/translation-engines/bergamot-models.json` |
| https://github.com/mozilla/firefox-translations-models | the models repository is archived; models moved to the `mozilla/translations` repository |
| https://huggingface.co/Helsinki-NLP/opus-mt-en-uk | model card states "License: apache-2.0" |
| https://huggingface.co/facebook/nllb-200-distilled-600M | licence tag `cc-by-nc-4.0`, which excludes it |
| https://wiki.apertium.org/wiki/Ukrainian, https://github.com/apertium/apertium-apy | Apertium is GPL-3.0; opened but not used for any conclusion |
| https://raw.githubusercontent.com/thedaviddelta/lingva-translate/main/README.md | "Lingva scrapes through Google Translate" |

## Hosted services

| Source | What the report takes from it |
|---|---|
| https://cloud.google.com/translate/pricing | "First 500,000 characters per month Free (applied as $10 credit every month)", then $20 per million; document translation $0.08 per page |
| https://cloud.google.com/translate/quotas | recommended request size up to 5K characters |
| https://cloud.google.com/translate/docs/advanced/translate-documents | DOC, DOCX, PDF, PPT and XLS; PDF up to 20 MB and 300 pages; input from Cloud Storage |
| https://cloud.google.com/translate/docs/advanced/glossary, https://cloud.google.com/translate/docs/languages, https://cloud.google.com/translate/data-usage | glossaries, Ukrainian in the language list, data use statement |
| https://azure.microsoft.com/en-us/pricing/details/cognitive-services/translator/ | F0 tier: "2 million characters ... free per month" |
| https://learn.microsoft.com/en-us/azure/ai-services/translator/service-limits | 50,000 characters per request; 1,000 array elements; and, on the same page, "F0 tier limit of 2 million characters per hour" (a second, separate limit that contradicts the pricing page unless read as two limits) |
| https://learn.microsoft.com/en-us/azure/ai-services/translator/text-translation/reference/v3/translate | `textType=html`, `class=notranslate` |
| https://learn.microsoft.com/en-us/azure/ai-services/translator/document-translation/overview | batch document translation needs Blob storage and a SAS token or managed identity |
| https://learn.microsoft.com/en-us/azure/ai-services/translator/responsible-ai/translator/data-privacy-security | text translation does not persist customer data |
| https://aws.amazon.com/translate/pricing/, https://docs.aws.amazon.com/translate/latest/dg/what-is-limits.html | 2 million characters per month for 12 months, $15 per million; 10,000 bytes per synchronous request |
| https://developers.deepl.com/docs/resources/usage-limits | 128 KiB per request; Markdown documents up to 1 MB; "Do not retry 456", the account quota is exhausted |
| https://developers.deepl.com/docs/api-reference/translate, .../document, .../glossaries, .../getting-started/supported-languages | `tag_handling` html and xml, `context`, glossaries, Ukrainian supported; documents are uploaded as files, no URL input found |
| https://www.deepl.com/en/pro | the page shows a "Free API Key" link; the free quota for new keys was not confirmed |
| https://mymemory.translated.net/doc/usagelimits.php, /doc/spec.php | 5,000 characters per day anonymous, 50,000 with an email; 500 bytes per query |
| https://laratranslate.com/pricing | "Free API up to 10K chars / month", "No credit card required" |

## Papers on model-assisted post-editing

| Source | What the report takes from it |
|---|---|
| https://arxiv.org/abs/2305.14878 | GPT-4 post-editing of machine translation: "GPT-4 could produce hallucinated edits, thereby urging caution" |
| https://arxiv.org/abs/2310.05824 | "LLM refinement process can further improve terminology recall" |
| https://aclanthology.org/2025.coling-main.591/ | neural machine translation "still faces significant challenges in ... context consistency, tense, and pronoun resolution" |
| https://aclanthology.org/2022.amta-upg.7/ | abstract only: post-editing with a glossary and GPT-3 |

## Pages that could not be used

The DeepL help centre (HTTP 403), the DeepL sign-up page (blocked, not retried), a removed DeepL plans page (404), and the Lingva public instance (HTTP 403 on all 12 requests, see the report).

## Probes of this repository

| Probe | Rerun | Output |
|---|---|---|
| translation engines | `tools/probes/translation-engines/run.sh` | `tools/probes/translation-engines/output/results.tsv` and `samples/out-*.json` |
| duplicate blocks | `tools/probes/memo-duplicates/run.sh` | `tools/probes/memo-duplicates/output/results.tsv` |
