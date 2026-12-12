#!/usr/bin/env python3
"""The translator command of the PDF engine: the text arrives on standard input, the answer goes to standard output.
It sends the text to the bridge with the run token (from the environment the supervisor gave the child) and exits
non-zero when the bridge refuses or fails, so the engine keeps the source text for that string.

The engine writes a readable PDF whatever happened to its strings, so every call must be accounted for where the
supervisor can see it. Before the text goes anywhere, the command creates a marker file of its own in the run's
directory (PDF_RUN_DIR/translator-pending); only a call that got its answer and wrote it to the engine removes its own
marker. A call that failed, was killed, or could not even write its marker leaves the run with a marker (or exits
without asking), and the supervisor does not accept a run that ends with a marker left. A later answer for the same
text removes nothing: the engine keeps the source text of one occurrence while another occurrence of the same text may
succeed."""
import os
import sys
import urllib.request
import uuid


def main():
    text = sys.stdin.buffer.read()
    base = os.environ.get("PDF_BRIDGE_URL", "")
    token = os.environ.get("PDF_RUN_TOKEN", "")
    run_dir = os.environ.get("PDF_RUN_DIR", "")
    if not base or not token or not run_dir:
        sys.stderr.write("no bridge address, run token or run directory\n")
        return 2
    marker = os.path.join(run_dir, "translator-pending", "%s-%d" % (uuid.uuid4().hex, os.getpid()))
    try:
        os.makedirs(os.path.dirname(marker), exist_ok=True)
        with open(marker, "wb"):
            pass
    except OSError as error:
        sys.stderr.write("cannot record the call: %s\n" % error)
        return 3  # no record, no call: the engine keeps the source and the supervisor sees a run it cannot vouch for
    request = urllib.request.Request(
        base.rstrip("/") + "/translate", data=text, method="POST",
        headers={"Content-Type": "text/plain; charset=utf-8", "X-Run-Token": token})
    try:
        with urllib.request.urlopen(request, timeout=float(os.environ.get("PDF_BRIDGE_TIMEOUT_S", "290"))) as answer:
            body = answer.read()
    except Exception as error:
        sys.stderr.write("bridge: %s\n" % error)
        return 1  # the marker stays
    sys.stdout.buffer.write(body)
    sys.stdout.flush()
    try:
        os.remove(marker)
    except OSError:
        pass  # the marker stays: the run is not accepted, which errs on the side of asking again
    return 0


if __name__ == "__main__":
    sys.exit(main())
