#!/usr/bin/env python3
"""Scores the fixed pairs of this probe with sacrebleu's default CHRF() and prints them as JSON.

    python3 reference.py <pairs.json> <rows.json> <golden directory>

Pairs with "decompose_hypothesis" are handed to both implementations after NFC normalisation, because the repository's
implementation normalises to NFC on purpose and sacrebleu does not; that normalisation is the one documented
difference, and it is applied to the input of the reference here, not hidden in the comparison.
"""
import json
import sys
import unicodedata
from pathlib import Path

import sacrebleu
from sacrebleu.metrics import CHRF

pairs_file, rows_file, golden = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
metric = CHRF()


def nfc(text):
    return unicodedata.normalize("NFC", text)


pairs = json.loads(pairs_file.read_text(encoding="utf-8"))
out_pairs = []
hypotheses, references = [], []
for pair in pairs:
    hypothesis = pair["hypothesis"]
    if pair.get("decompose_hypothesis"):
        hypothesis = unicodedata.normalize("NFD", hypothesis)
    hypothesis, reference = nfc(hypothesis), nfc(pair["reference"])
    hypotheses.append(hypothesis)
    references.append(reference)
    out_pairs.append({"id": pair["id"], "sacrebleu": metric.sentence_score(hypothesis, [reference]).score})

rows = json.loads(rows_file.read_text(encoding="utf-8"))["rows"]
golden_hypotheses, golden_references = [], []
golden_docs = []
for row in rows:
    reference = nfc((golden / "uk" / row["name"]).read_text(encoding="utf-8"))
    hypothesis = nfc(row["hypothesis"])
    golden_hypotheses.append(hypothesis)
    golden_references.append(reference)
    golden_docs.append({"id": row["name"], "sacrebleu": metric.sentence_score(hypothesis, [reference]).score})

print(
    json.dumps(
        {
            "sacrebleu_version": sacrebleu.__version__,
            "signature": str(metric.get_signature()),
            "pairs": out_pairs,
            "pairs_corpus": metric.corpus_score(hypotheses, [references]).score,
            "golden_documents": golden_docs,
            "golden_corpus": metric.corpus_score(golden_hypotheses, [golden_references]).score,
        },
        indent=2,
        ensure_ascii=False,
    )
)
