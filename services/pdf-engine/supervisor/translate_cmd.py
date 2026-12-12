#!/usr/bin/env python3
"""The translator command of the PDF engine: the text arrives on standard input, the answer goes to standard output.
It sends the text to the bridge with the run token (from the environment the supervisor gave the child) and exits
non-zero when the bridge refuses or fails, so the engine keeps the source text for that string."""
import os
import sys
import urllib.request


def main():
    text = sys.stdin.buffer.read()
    base = os.environ.get("PDF_BRIDGE_URL", "")
    token = os.environ.get("PDF_RUN_TOKEN", "")
    if not base or not token:
        sys.stderr.write("no bridge address or run token\n")
        return 2
    request = urllib.request.Request(
        base.rstrip("/") + "/translate", data=text, method="POST",
        headers={"Content-Type": "text/plain; charset=utf-8", "X-Run-Token": token})
    try:
        with urllib.request.urlopen(request, timeout=float(os.environ.get("PDF_BRIDGE_TIMEOUT_S", "290"))) as answer:
            body = answer.read()
    except Exception as error:
        sys.stderr.write("bridge: %s\n" % error)
        return 1
    sys.stdout.buffer.write(body)
    sys.stdout.flush()
    return 0


if __name__ == "__main__":
    sys.exit(main())
