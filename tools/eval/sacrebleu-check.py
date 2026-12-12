#!/usr/bin/env python3
"""Compares the chrF of tools/eval/chrf.mjs with sacrebleu on saved rows.

    python3 -m venv .venv && .venv/bin/pip install sacrebleu==2.6.0
    .venv/bin/python tools/eval/sacrebleu-check.py docs/evidence/quality/engine-alone-20261212 > check.json

It reads rows.json and summary.json of one measured run (summary.json holds the scores that measure.mjs printed for
the same rows), scores every document and the corpus with sacrebleu's default CHRF() (character n-grams of order 6,
no word n-grams, beta 2, whitespace removed), and prints both numbers side by side as JSON. Nothing is written.
"""
import json
import sys
from pathlib import Path

import sacrebleu
from sacrebleu.metrics import CHRF

run = Path(sys.argv[1])
rows = json.loads((run / "rows.json").read_text(encoding="utf-8"))["rows"]
summary = json.loads((run / "summary.json").read_text(encoding="utf-8"))
golden = Path(__file__).resolve().parent / "golden"

chrf = CHRF()
mine = {d["name"]: d["chrf"] for d in summary["per_document"]}
documents = []
hypotheses, references, copies = [], [], []
for row in rows:
    reference = (golden / "uk" / row["name"]).read_text(encoding="utf-8")
    source = (golden / "en" / row["name"]).read_text(encoding="utf-8")
    hypotheses.append(row["hypothesis"])
    references.append(reference)
    copies.append(source)
    score = chrf.sentence_score(row["hypothesis"], [reference]).score
    documents.append(
        {
            "name": row["name"],
            "ours": mine[row["name"]],
            "sacrebleu": round(score, 3),
            "ours_equals_sacrebleu_to_one_decimal": round(score, 1) == mine[row["name"]],
        }
    )

corpus = chrf.corpus_score(hypotheses, [references]).score
copy_corpus = chrf.corpus_score(copies, [references]).score
print(
    json.dumps(
        {
            "sacrebleu_version": sacrebleu.__version__,
            "signature": str(chrf.get_signature()),
            "corpus": {"ours": summary["quality"]["score"], "sacrebleu": round(corpus, 3)},
            "copy_baseline": {"ours": summary["quality"]["copy_baseline"], "sacrebleu": round(copy_corpus, 3)},
            "documents": documents,
        },
        indent=2,
        ensure_ascii=False,
    )
)
