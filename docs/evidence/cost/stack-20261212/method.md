# Latency and cost per document through the stack, 2026-12-12

What was measured: the wall time of a job through the public API of the compose stack, and the cost of each job as the ledger records it. The stack ran the code of commit `fda96c7` (the PR chain at that time) with the real translation engine and the real PDF engine, and without an OpenAI key, so the model stage did not run in any sample.

How each sample was taken:

1. The engine memo was emptied (`truncate translation_memo, translation_memo_claim` in the stack's own database), so no sample was served from an earlier one.
2. A fresh account was registered and signed in.
3. The file was sent to `POST /jobs?sourceLanguage=en&targetLanguage=uk` with a new `Idempotency-Key`. The clock started just before this request.
4. `GET /jobs/:id` was polled every 250 ms. The clock stopped at the first poll that showed a terminal state.
5. The output was downloaded and its size recorded, and the ledger rows of the job were read from `ledger_events` (row count, `cost_micros`, `estimated_cost_micros`, `tokens_in + tokens_out`).

Samples were taken one after another, never two at once. The host was a shared development machine (12 cores, 31 GB) with a load average between 14 and 26 during the run, so the times include that contention.

Inputs:

- Markdown: `sample.md` in this folder (162 bytes, 8 units), 20 samples.
- PDF: `tools/probes/pdf-engine/fixtures/short.pdf` (three pages), 20 samples.

The script that took the samples is `measure.mjs` in this folder (`node measure.mjs --api <url> --pg-container <postgres container> --file <input> --type <media type> --samples 20 --out <file>`). Raw rows: `rows.csv`, one line per sample (the job ids of a throwaway stack are left out). Every figure below is recomputed from `rows.csv`. Percentiles are nearest rank over the 20 samples of one input.

| Input | Samples | Succeeded | p50 | p95 | Min | Max | Cost per document | Ledger rows per job |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Markdown | 20 | 20 | 1.73 s | 2.51 s | 1.16 s | 3.75 s | 0 micros | 8 |
| PDF | 20 | 20 | 37.6 s | 57.7 s | 29.5 s | 59.8 s | 0 micros | 32 |

Every Markdown job reported 1 block kept in the source language, and every PDF job 6 strings kept in the source language.

What these numbers cover: one short document of each format, one job at a time, an empty memo, the engine stage only. What they do not cover: the model stage (no key, so no paid call, no token and no model latency), concurrent jobs, larger documents, and a warm memo. The cost of 0 micros is the cost of the local engine as the ledger counts it; with a key, the model stage of a document is bounded by `LLM_JOB_CAP_MICROS` (263375 micros by default), and its real cost was not measured.
