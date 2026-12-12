#!/usr/bin/env python3
"""The translator command of the PDF engine: the text arrives on standard input, the answer goes to standard output.
It sends the text to the bridge with the run token (from the environment the supervisor gave the child) and exits
non-zero when the bridge refuses or fails, so the engine keeps the source text for that string.

The engine writes a readable PDF whatever happened to its strings, so a failure here must be remembered where the
supervisor can see it: a failed string leaves a marker file named by the hash of its text in the run's own directory
(PDF_RUN_DIR), and a later answer for the same text removes it. The supervisor does not accept a run that ends with a
marker left."""
import hashlib
import os
import sys
import urllib.request


def marker_path(text):
    run_dir = os.environ.get("PDF_RUN_DIR", "")
    if not run_dir:
        return None
    return os.path.join(run_dir, "translator-failures", hashlib.sha256(text).hexdigest())


def mark_failed(text):
    path = marker_path(text)
    if path is None:
        return
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb"):
            pass
    except OSError:
        pass


def mark_answered(text):
    path = marker_path(text)
    if path is not None:
        try:
            os.remove(path)
        except OSError:
            pass


def main():
    text = sys.stdin.buffer.read()
    base = os.environ.get("PDF_BRIDGE_URL", "")
    token = os.environ.get("PDF_RUN_TOKEN", "")
    if not base or not token:
        sys.stderr.write("no bridge address or run token\n")
        mark_failed(text)
        return 2
    request = urllib.request.Request(
        base.rstrip("/") + "/translate", data=text, method="POST",
        headers={"Content-Type": "text/plain; charset=utf-8", "X-Run-Token": token})
    try:
        with urllib.request.urlopen(request, timeout=float(os.environ.get("PDF_BRIDGE_TIMEOUT_S", "290"))) as answer:
            body = answer.read()
    except Exception as error:
        sys.stderr.write("bridge: %s\n" % error)
        mark_failed(text)
        return 1
    sys.stdout.buffer.write(body)
    sys.stdout.flush()
    mark_answered(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
