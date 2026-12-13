# Model stage on one live job, 2026-12-13

What was measured: one translation job of the three-page sample PDF (`tools/probes/pdf-engine/fixtures/short.pdf`) through the public API of the compose stack at commit `0f854ac`, with a provider key set on the worker only for this job. Model `gpt-6-luna`, `reasoning_effort` `none` (sent when a request offers tools), job cap `LLM_JOB_CAP_MICROS` 10000.

How it was taken:

1. A baseline job of the same file was run on the same commit without a key, with the job queue empty and the memo emptied. Cyrillic share of the output text 0.802 (832 of 1037 letters), 6 strings kept in the source language, `low_confidence_count` 6, no improvement.
2. The queue was empty again and the memo emptied again, then the worker was recreated with the key in its environment, and exactly one job was submitted. The worker was recreated without the key afterwards.
3. The cost, the tokens and the turns were read from the ledger (`ledger_events`, stage `improve`) and from the improvement rows of the job. The output was compared with the baseline output by Cyrillic share, the list of kept strings and a text diff.

Result: the job succeeded in 39.6 s. The provider accepted all 22 requests. Five strings were flagged: 2 improved, 1 kept the engine text (`no_accepted_edit`), 2 skipped at the turn limit of six (`max_turns`). Totals: 22 turns, 17411 tokens in, 1235 out, 2367 micro-dollars (about $0.0024) of the 10000 cap. Cyrillic share 0.802 to 0.894 (956 of 1069 letters), kept strings 6 to 4, `low_confidence_count` 6 to 4, `improved_blocks` 2. The output is a valid three-page PDF.

`strings.csv` has one row per flagged string: the string subject id, the outcome, the number of turns, tokens in, tokens out and cost in micro-dollars. The rows sum to the totals above.

What this does not cover: one document, one run (n=1), so no spread and no average. The quality was judged by reading the two changed passages (English removed and the sense kept), not by a metric, and whether the two improved strings are as good as a human translator would accept is not shown. Two strings used all six turns without an accepted edit, so the turn limit shaped the result. No other document, model, language pair or concurrent job was run. The document text, job identifiers and the key are not stored here.
