# PDF engine probes

Five probes that decide how the pipeline may use the PDF translation engine (pdf2zh-next 2.10.2 with BabelDOC 0.7.1) with the translation engine (LibreTranslate v1.10.0, English to Ukrainian). The research behind them is in `docs/research/pdf/`.

## Reproduce

```
tools/probes/pdf-engine/run.sh
```

`run.sh` runs the five probes in order and prints one exit code per probe. A single probe is run by name, for example `tools/probes/pdf-engine/run.sh egress`, or by calling its script directly.

Needs Docker, Node 24, `pdftotext` and `pdfinfo` (poppler-utils) on the host, and internet for the first image pull and for the one-time download of the translation models (about 210 MB, into a volume the run creates and removes). A full run takes about half an hour on an idle machine. Each script waits while the one-minute load average is 20 or higher.

## What each probe shows

| Script | Question | Main output rows |
| --- | --- | --- |
| `placeholders.sh` | Do the placeholders and numbers in the strings the engine sends survive the translator, and does the translator ever answer with no translation | `[placeholder-result]`, `[garbage-answer]`, `[number-mismatches]` |
| `egress.sh` | What does the engine contact outside while it translates, on an internal network and on an open one | `internal: external_hosts=0 output=identical` |
| `ranges.sh` | Can a PDF be translated in page ranges and merged, and what does recovery from a killed run look like | page counts, per-page text comparison, `killed: ...`, `engine_cache: ...` |
| `bad-input.sh` | What does the engine do with an empty file, a file that is no PDF, a truncated file and a password-protected file, and which translator does it use when none is selected | one `input=` row per file, `default_translator=` |
| `identity.sh` | What does a translator command receive besides the text, how many requests are in flight, which strings repeat, and how does the translator timeout behave | `max_in_flight=`, `same_string_set=`, `[translator-timeout]` |

## Output

`output/` holds the printed rows of each probe and is plain ASCII. `samples/` holds the output that contains translated text (the logs of what the engine sent to the translator and what came back); it is the one place in the repository where text in another language may live. Environment variables `PROBE_OUT` and `PROBE_SAMPLES` redirect both, `PROBE_FIXTURES` points the probes at other input files, and `PROBE_WORK` sets the scratch directory (default: the system temporary directory).

## Safety

Both images are named by digest and are never removed. Every container, network and volume a probe creates is recorded by id in the moment it is created, in a file in the scratch directory, and is removed by that id when the script ends or is interrupted. Nothing is stopped or removed by name or pattern and nothing is pruned. The translation runs on a network created as internal, so the engine cannot reach the outside while it translates, except in the control run of `egress.sh`, which is the one run on an open network.

## Fixtures

`fixtures/` holds three small synthetic PDFs (`tiny.pdf`, one page; `short.pdf`, three pages; `paper.pdf`, nine pages in two columns with formulas, numbers and a table) and five broken inputs under `fixtures/bad/`. All names, organisations and addresses in them are invented. They are made by `helpers/make_fixtures.py` from `helpers/fixtures-content.json`, followed by `helpers/add_correspondence.py` on `paper.pdf`, both inside the engine image:

```
docker run --rm --user root --entrypoint sh -v "$PWD/tools/probes/pdf-engine/helpers:/helpers:ro" -v "$PWD/tools/probes/pdf-engine/fixtures:/fixtures" awwaawwa/pdfmathtranslate-next@sha256:d7ff3755f8ae93a7d42a655ce228722990dbdddd5eaff7ea86ee8a3fb80bf453 -c 'python /helpers/make_fixtures.py /helpers/fixtures-content.json /fixtures && python /helpers/add_correspondence.py /helpers/fixtures-content.json /fixtures/paper.pdf'
```

## Tests

`tests/` holds the tests of the report helpers, of the logging translator command and of the layout rules of this directory. Run them through the project's test runner: `node --test tools/probes/pdf-engine/tests/*.test.mjs` (Node does not accept a directory as an argument).
