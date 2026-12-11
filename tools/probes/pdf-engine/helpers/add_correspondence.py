#!/usr/bin/env python3
"""Add correspondence lines to the first page of a PDF."""
import json
import os
import sys
import tempfile

import pymupdf


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: add_correspondence.py CONTENT.json PDF", file=sys.stderr)
        return 2
    with open(sys.argv[1], encoding="utf-8") as stream:
        lines = json.load(stream).get("correspondence", [])
    pdf = sys.argv[2]
    if lines:
        directory = os.path.dirname(os.path.abspath(pdf))
        fd, tmp = tempfile.mkstemp(dir=directory, suffix=".pdf")
        os.close(fd)
        try:
            with pymupdf.open(pdf) as doc:
                page = doc[0]
                for index, text in enumerate(lines):
                    point = (60, 30 + 14 * index)
                    page.insert_text(point, text, fontname="helv", fontsize=9)
                doc.save(tmp, deflate=True, deflate_fonts=True, garbage=4, clean=True)
            os.replace(tmp, pdf)
        finally:
            if os.path.exists(tmp):
                os.unlink(tmp)
    print(f"added {len(lines)} correspondence lines to {pdf}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
