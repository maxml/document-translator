#!/usr/bin/env python3
"""Translator command for the PDF engine probe: stdin text -> stdout translation."""
import json
import os
import sys
import time
import urllib.request


def log(path, event):
    if not path:
        return
    line = (json.dumps(event, ensure_ascii=False) + "\n").encode("utf-8")
    fd = os.open(path, os.O_WRONLY | os.O_APPEND | os.O_CREAT, 0o644)
    try:
        os.write(fd, line)
    finally:
        os.close(fd)


def sleep_with_ticks(path, cid, total):
    left = total
    while left > 0:
        step = min(1.0, left)
        time.sleep(step)
        left -= step
        log(path, {"event": "tick", "id": cid, "t": time.time()})


def translate(text, base, source, target):
    body = json.dumps(
        {"q": text, "source": source, "target": target, "format": "text"}
    ).encode("utf-8")
    req = urllib.request.Request(
        base.rstrip("/") + "/translate",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        answer = json.loads(resp.read().decode("utf-8"))["translatedText"]
    if not isinstance(answer, str):
        raise TypeError("translatedText is not a string")
    return answer


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    raw = sys.stdin.buffer.read()
    text = raw.decode("utf-8", "replace")
    env = os.environ
    base = env.get("LT_URL") or "http://lt:5000"
    source = env.get("PROBE_SOURCE") or "en"
    target = env.get("PROBE_TARGET") or "uk"
    path = env.get("PROBE_TRANSLATOR_LOG") or ""
    skip = env.get("PROBE_SLEEP_SKIP") or ""
    try:
        secs = float(env.get("PROBE_SLEEP_SECONDS") or 0)
    except ValueError:
        secs = 0.0
    cid = f"{os.getpid()}-{time.time_ns()}"
    log(path, {
        "event": "start",
        "id": cid,
        "pid": os.getpid(),
        "t": time.time(),
        "argv": sys.argv,
        "env_names": sorted(os.environ),
        "stdin_bytes": len(raw),
        "src": text,
    })
    if secs > 0 and not (skip and text == skip):
        sleep_with_ticks(path, cid, secs)
    try:
        if text.strip() == "":
            answer = text
        else:
            answer = translate(text, base, source, target)
    except Exception as exc:
        log(path, {"event": "error", "id": cid, "t": time.time(), "message": str(exc)})
        sys.stderr.write(str(exc) + "\n")
        return 1
    log(path, {"event": "end", "id": cid, "t": time.time(), "out": answer})
    sys.stdout.write(answer)
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
