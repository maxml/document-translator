#!/usr/bin/env python3
"""Stand-in for the PDF engine and for its inspector, for tests that run without the engine image.

  stand_in.py engine [pdf2zh_next flags...] INPUT    behaves as the engine does where the pipeline depends on it:
      it takes the strings of the input (the `(text) Tj` operators), calls the translator command for each one,
      concurrently, with the run token in the environment, ends a command that outlasts --clitranslator-timeout
      (three attempts, then it keeps the source text and still exits 0), and writes OUTDIR/<name>.<lang>.mono.pdf.
      STAND_IN_MODE=hang: never finishes; hang_after: translates every string, then never finishes; STAND_IN_MODE=no_output: exits 0 and writes nothing;
      lose_first_command, lose_every_command: the translator command of the first string, or of every string, ends before it records its call.
  stand_in.py inspect INPUT                          prints the JSON line of inspect_pdf.py from the raw bytes.
"""
import json
import os
import re
import subprocess
import sys
import threading
import time

STRING = re.compile(rb"\(((?:[^()\\]|\\.)*)\)\s*Tj")
STREAM = re.compile(rb"stream\n(.*?)\nendstream", re.S)


def inspect(path):
    time.sleep(float(os.environ.get("STAND_IN_INSPECT_DELAY_S", "0")))  # a slow reader, for the tests of removal during it
    try:
        data = open(path, "rb").read()
    except OSError:
        return {"pages": 0, "corrupt": True, "encrypted": False, "has_text": False}
    if b"/Encrypt" in data:
        return {"pages": 0, "corrupt": False, "encrypted": True, "has_text": False}
    if not data.startswith(b"%PDF-") or b"%%EOF" not in data[-1024:]:
        return {"pages": 0, "corrupt": True, "encrypted": False, "has_text": False}
    pages = len(re.findall(rb"/Type\s*/Page(?![a-zA-Z])", data))
    result = {"pages": pages, "corrupt": pages == 0, "encrypted": False, "has_text": bool(STRING.search(data))}
    streams = STREAM.findall(data)  # one content stream per page in the fixtures
    if len(streams) == pages:
        result["text_chars"] = [sum(len(m.group(1)) for m in STRING.finditer(stream)) for stream in streams]
        result["text_pages"] = [bool(STRING.search(stream)) for stream in streams]
        result["text_lines"] = [[[m.group(1).decode("utf-8", "replace")] for m in STRING.finditer(stream)] for stream in streams]
    return result


def engine(argv):
    options = {}
    index = 0
    while index < len(argv) - 1:
        if argv[index].startswith("--") and not argv[index + 1].startswith("--") and argv[index] in (
                "--clitranslator-command", "--clitranslator-timeout", "--output", "--lang-in", "--lang-out", "--qps"):
            options[argv[index]] = argv[index + 1]
            index += 2
        else:
            index += 1
    source = argv[-1]
    mode = os.environ.get("STAND_IN_MODE", "")
    if os.environ.get("STAND_IN_MODE_FILE"):  # a test changes the mode between runs of one supervisor
        try:
            mode = open(os.environ["STAND_IN_MODE_FILE"]).read().strip()
        except OSError:
            pass
    if mode == "hang":
        time.sleep(86400)
    time.sleep(float(os.environ.get("STAND_IN_DELAY_S", "0")))  # a slow run, for the tests of the retention rules
    command = options.get("--clitranslator-command", "")
    timeout = float(options.get("--clitranslator-timeout", "60"))
    data = open(source, "rb").read()
    answers = {}
    lock = threading.Lock()

    strings = [match.group(1) for match in STRING.finditer(data)]
    # The translator command of these strings starts without its run directory: it ends before it records or asks anything.
    lost = set(strings if mode == "lose_every_command" else strings[:1] if mode == "lose_first_command" else [])

    def translate(text):
        env = dict(os.environ)
        if text in lost:
            env.pop("PDF_RUN_DIR", None)
        for _ in range(3):
            try:
                done = subprocess.run(command, shell=True, input=text, capture_output=True, timeout=timeout, env=env)
            except subprocess.TimeoutExpired:
                continue
            if done.returncode == 0:
                with lock:
                    answers[text] = done.stdout
                return
        with lock:
            answers[text] = text  # the engine keeps the source text and exits 0

    threads =[threading.Thread(target=translate, args=(text,)) for text in strings]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    if mode == "hang_after":  # every string was translated, then the process never finishes
        time.sleep(86400)
    if mode == "no_output":
        return 0
    if mode == "blank_output":  # a readable PDF with every page and none of the text
        out = STRING.sub(b"", data)
    elif mode == "keep_headings":  # every page keeps its first string (a heading) and loses the rest
        def heading(match):
            first = [True]

            def keep(m):
                if first[0]:
                    first[0] = False
                    return b"(" + answers.get(m.group(1), m.group(1)) + b") Tj"
                return b""

            return STRING.sub(keep, match.group(0))

        out = STREAM.sub(heading, data)
    elif mode == "drop_second_page":  # the text of every page but the second one survives
        seen = []

        def page(match):
            seen.append(1)
            body = match.group(0)
            if len(seen) == 2:
                return STRING.sub(b"", body)
            return STRING.sub(lambda m: b"(" + answers.get(m.group(1), m.group(1)) + b") Tj", body)

        out = STREAM.sub(page, data)
    else:
        out = STRING.sub(lambda m: b"(" + answers.get(m.group(1), m.group(1)) + b") Tj", data)
    name = os.path.splitext(os.path.basename(source))[0]
    os.makedirs(options.get("--output", "."), exist_ok=True)
    with open(os.path.join(options.get("--output", "."), "%s.%s.mono.pdf" % (name, options.get("--lang-out", "xx"))), "wb") as handle:
        handle.write(out)
    return 0


if __name__ == "__main__":
    if sys.argv[1] == "inspect":
        print(json.dumps(inspect(sys.argv[2])))
    else:
        sys.exit(engine(sys.argv[2:]))
