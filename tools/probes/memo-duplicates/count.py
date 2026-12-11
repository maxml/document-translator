#!/usr/bin/env python3
"""Count exact duplicate translation blocks inside each document."""
import argparse
import os
import re
import sys
import unicodedata

TS = re.compile(r"^\[\d\d:\d\d:\d\d\]\s*")
HEAD = re.compile(r"^#+ (.*)$")
ITEM = re.compile(r"^\s*(?:[-*+]|\d+\.) (.*)$")
SEP = re.compile(r"[-: ]*")
FENCES = (chr(96) * 3, "~" * 3)
COLUMNS = ["file", "kind", "blocks", "distinct_blocks", "duplicate_blocks",
           "duplicate_blocks_min25", "duplicate_chars_pct"]


def normalize(s):
    s = unicodedata.normalize("NFC", s)
    return s.replace("\r\n", "\n").replace("\r", "\n").strip()


def strip_front_matter(lines):
    if lines and lines[0] == "---":
        for i in range(1, len(lines)):
            if lines[i] == "---":
                return lines[i + 1:]
    return lines


def strip_fences(lines):
    out, inside = [], False
    for line in lines:
        if line.startswith(FENCES):
            inside = not inside
        elif not inside:
            out.append(line)
    return out


def table_blocks(line):
    s = line.strip()[1:]
    if s.endswith("|"):
        s = s[:-1]
    cells = [c.strip() for c in s.split("|")]
    if all(SEP.fullmatch(c) for c in cells):
        return []
    return [c for c in cells if c]


def run_blocks(run):
    blocks, cur = [], []

    def flush():
        if cur:
            blocks.append("\n".join(cur))
            cur.clear()

    for line in run:
        head, item = HEAD.match(line), ITEM.match(line)
        if head:
            flush()
            blocks.append(head.group(1))
        elif line.strip().startswith("|"):
            flush()
            blocks.extend(table_blocks(line))
        elif item:
            flush()
            cur.append(item.group(1))
        else:
            cur.append(line.strip())
    flush()
    return blocks


def split_blocks(text, kind):
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = text.split("\n")
    raw = []
    if kind == "txt":
        raw = [TS.sub("", line) for line in lines]
    else:
        lines = strip_fences(strip_front_matter(lines))
        run = []
        for line in lines + [""]:
            if line.strip():
                run.append(line)
            else:
                raw.extend(run_blocks(run))
                run = []
    blocks = [normalize(b) for b in raw]
    return [b for b in blocks if b]


def count(blocks):
    uniq = set(blocks)
    long_blocks = [b for b in blocks if len(b) >= 25]
    return {
        "blocks": len(blocks),
        "distinct": len(uniq),
        "duplicate_blocks": len(blocks) - len(uniq),
        "duplicate_blocks_min25": len(long_blocks) - len(set(long_blocks)),
        "chars": sum(len(b) for b in blocks),
        "distinct_chars": sum(len(b) for b in uniq),
    }


def expand_paths(paths):
    files = []
    for p in paths:
        if os.path.isdir(p):
            for name in sorted(os.listdir(p)):
                full = os.path.join(p, name)
                if name.endswith((".md", ".txt")) and os.path.isfile(full):
                    files.append(full)
        elif os.path.isfile(p):
            files.append(p)
        else:
            print("skipping missing path: " + p, file=sys.stderr)
    return files


def row(name, kind, c):
    chars = c["chars"]
    pct = 100 * (chars - c["distinct_chars"]) / chars if chars else 0.0
    vals = [name, kind, c["blocks"], c["distinct"], c["duplicate_blocks"],
            c["duplicate_blocks_min25"], "%.1f" % pct]
    return "\t".join(str(v) for v in vals)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="+", metavar="PATH")
    args = parser.parse_args(argv)
    files = expand_paths(args.paths)
    if not files:
        print("no input files", file=sys.stderr)
        return 2
    print("\t".join(COLUMNS))
    total = {}
    for path in files:
        kind = "md" if path.endswith(".md") else "txt"
        with open(path, encoding="utf-8", newline="") as fh:
            c = count(split_blocks(fh.read(), kind))
        for k, v in c.items():
            total[k] = total.get(k, 0) + v
        print(row(os.path.basename(path), kind, c))
    print(row("TOTAL", "-", total))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
