"""Build small synthetic PDF fixtures. Usage: python make_fixtures.py CONTENT.json OUTDIR"""
import json
import re
import sys
from pathlib import Path

import pymupdf

FONTS = {"i": "tiit", "s": "symb", "c": "cour"}
RUN = re.compile(r"\{\{([isc]):(.*?)\}\}")
COLS = ((60, 285), (310, 535))
SIZE, LEAD = 11, 14

def parse(s, base="helv"):
    runs = []
    for part in re.split(r"(\{\{[isc]:.*?\}\})", s):
        m = RUN.fullmatch(part)
        if m:
            runs.append((m[2], FONTS[m[1]]))
        elif part:
            runs.append((part, base))
    return runs

def tlen(text, font, size):
    return pymupdf.get_text_length(text, fontname=font, fontsize=size)

def put(page, x, y, s, font="helv", size=10):
    for text, f in parse(s, font):
        page.insert_text((x, y), text, fontname=f, fontsize=size)
        x += tlen(text, f, size)
    return x

def flow_para(page, rect, runs, size, leading):
    x0, y0, x1, y1 = rect
    sp = tlen(" ", "helv", size)
    x, y, lines, words, pending = x0, y0 + size, 1, [], False
    for text, font in runs:
        if text[:1].isspace():
            pending = True
        for i, word in enumerate(text.split()):
            w = tlen(word, font, size)
            gap = sp if words and (i > 0 or pending) else 0
            if x + gap + w > x1 and x > x0:
                x, y, gap, lines = x0, y + leading, 0, lines + 1
            x += gap
            words.append((x, y, word, font))
            x += w
            pending = False
        if text[-1:].isspace():
            pending = True
    if y0 + lines * leading > y1:
        return None
    for wx, wy, word, font in words:
        page.insert_text((wx, wy), word, fontname=font, fontsize=size)
    return y0 + lines * leading + 8

def stack(page, rect, texts):
    y = rect[1]
    for t in texts:
        ny = flow_para(page, (rect[0], y, rect[2], rect[3]), parse(t), SIZE, LEAD)
        if ny is None:
            print(f"warning: paragraph does not fit in {rect}", file=sys.stderr)
            break
        y = ny
    return y

def new_page(doc, c, table=False):
    page = doc.new_page(width=595, height=842)
    put(page, 72, 810, c["footer"], "helv", 8)
    if table:
        draw_table(page, 700, c["table"])
    return page

def draw_table(page, top, t):
    put(page, 72, top, t["caption"])
    for r, row in enumerate(t["rows"]):
        for j, cell in enumerate(row):
            put(page, 72 + 150 * j, top + 16 * (r + 1), str(cell), "hebo" if r == 0 else "helv")
    page.draw_rect(pymupdf.Rect(68, top - 12, min(72 + 150 * max(map(len, t["rows"])) - 10, 555), top + 16 * len(t["rows"]) + 6))

def author_block(page, x, y, a):
    put(page, x, y, a["name"], "hebo", 11)
    put(page, x, y + 14, a["org"], "helv", 10)
    put(page, x, y + 28, a["mail"], "cour", 9)

def save(doc, path):
    doc.set_metadata({})
    doc.save(str(path), deflate=True, deflate_fonts=True, garbage=4, clean=True)
    pages = len(doc)
    doc.close()
    return pages

def build_tiny(c, path):
    doc = pymupdf.open()
    page = new_page(doc, c)
    put(page, 72, 80, c["title"], "hebo", 16)
    stack(page, (72, 100, 523, 700), c["tiny"])
    return save(doc, path)

def build_short(c, path):
    doc, S, sh = pymupdf.open(), c["sentences"], c["short"]
    pages = ((sh["heading"], sh["paragraphs"]), ("2 Results", [" ".join(S[:4])]),
             ("3 Notes", [" ".join(S[4:10]), sh["paragraphs"][0]]))
    for i, (head, paras) in enumerate(pages):
        page = new_page(doc, c)
        put(page, 72, 70, head, "hebo", 16)
        y = stack(page, (72, 90, 523, 760), paras)
        if i == 0:
            author_block(page, 72, y + 11, c["authors"][0])
        elif i == 1:
            draw_table(page, y + 16, c["table"])
    return save(doc, path)

def front_page(doc, c):
    page = new_page(doc, c)
    title = c["title"]
    put(page, (595 - sum(tlen(t, f, 18) for t, f in parse(title, "hebo"))) / 2, 70, title, "hebo", 18)
    for i, a in enumerate(c["authors"][:3]):
        author_block(page, 60 + 170 * i, 100, a)
    put(page, 72, 170, "Abstract", "hebo", 12)
    stack(page, (72, 176, 523, 300), c["abstract"])
    return page

def build_paper(c, path):
    doc, S, H = pymupdf.open(), c["sentences"], c["headings"]
    page, slot, y, k, sec = front_page(doc, c), 0, 330.0, 0, 0  # slot = 2 * page_index + column
    body = lambda k: " ".join(S[(5 * k + d) % len(S)] for d in (0, 7, 13))

    def place(text, head=False):
        nonlocal page, slot, y
        for _ in range(4):
            x0, x1 = COLS[slot % 2]
            args = (parse(text, "hebo"), 12, 18) if head else (parse(text), SIZE, LEAD)
            ny = flow_para(page, (x0, y, 9999 if head else x1, 690 if slot // 2 == 4 else 780), *args)
            if ny is not None:
                y = ny
                return
            slot += 1
            if slot % 2 == 0:
                page = new_page(doc, c, slot // 2 == 4)
            y = 330.0 if slot < 2 else 70.0
        raise RuntimeError("block does not fit in an empty column")

    while True:
        jobs = [(body(k), False)] + [(body(0), False)] * (k == 12)
        if k % 5 == 0:
            sec += 1
            jobs.insert(0, (f"{sec} {H[(sec - 1) % len(H)]}", True))
        for text, head in jobs:
            place(text, head)
            if slot == 17 and not head:
                return save(doc, path)
        k += 1

def main():
    c = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    out = Path(sys.argv[2])
    bad = out / "bad"
    bad.mkdir(parents=True, exist_ok=True)

    def report(path, pages="-"):
        print(f"wrote {path.relative_to(out).as_posix()} {path.stat().st_size} {pages}")

    for name, build in (("tiny.pdf", build_tiny), ("short.pdf", build_short), ("paper.pdf", build_paper)):
        report(out / name, build(c, out / name))
    data = (out / "short.pdf").read_bytes()
    plain = {"zero.pdf": b"", "not-a-pdf.pdf": b"This file is plain text, not a PDF.\n", "truncated.pdf": data[: len(data) // 2]}
    for name, blob in plain.items():
        (bad / name).write_bytes(blob)
        report(bad / name)
    for name, upw in (("user-password.pdf", "user-secret"), ("owner-password.pdf", "")):
        doc = pymupdf.open(stream=data, filetype="pdf")
        doc.set_metadata({})
        doc.save(str(bad / name), deflate=True, garbage=3, encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw=upw, owner_pw="owner-secret")
        doc.close()
        report(bad / name)

if __name__ == "__main__":
    main()
