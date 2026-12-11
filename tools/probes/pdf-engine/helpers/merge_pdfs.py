#!/usr/bin/env python3
import sys

import pymupdf

if len(sys.argv) < 4:
    print("Usage: merge_pdfs.py OUT.pdf IN1.pdf IN2.pdf ...", file=sys.stderr)
    sys.exit(2)

output, inputs = sys.argv[1], sys.argv[2:]
merged = pymupdf.open()
for path in inputs:
    with pymupdf.open(path) as source:
        merged.insert_pdf(source)
pages = merged.page_count
merged.save(output)
merged.close()
print("merged %d files -> %s pages=%d" % (len(inputs), output, pages))

