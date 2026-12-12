#!/usr/bin/env python3
"""Reads a PDF with PyMuPDF (inside the engine image) and prints one JSON line:
{"pages": N, "corrupt": bool, "encrypted": bool, "has_text": bool, "text_pages": [bool per page],
"text_chars": [N per page], "text_lines": [[line, ...] per page]}. It never raises."""
import json
import sys


def main(path):
    result = {"pages": 0, "corrupt": False, "encrypted": False, "has_text": False}
    try:
        import pymupdf
        document = pymupdf.open(path)
    except Exception:
        result["corrupt"] = True
        return result
    try:
        if document.needs_pass or document.is_encrypted:
            result["encrypted"] = True
            return result
        result["pages"] = document.page_count
        texts = [page.get_text("text").strip() for page in document]
        result["text_lines"] = [text.splitlines() for text in texts]
        result["text_chars"] = [len(text) for text in texts]
        result["text_pages"] = [count > 0 for count in result["text_chars"]]
        result["has_text"] = any(result["text_pages"])
    except Exception:
        result["corrupt"] = True
    finally:
        document.close()
    return result


if __name__ == "__main__":
    print(json.dumps(main(sys.argv[1])))
