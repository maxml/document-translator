#!/usr/bin/env python3
"""Supervisor of the PDF engine service.

It runs inside the pinned engine image (standard library only) and knows one thing: how to run one engine child per
request, with a wall-clock deadline, and how to end that child. It is the child's parent and keeps its handle under the
run token, so a child is ended by the token and by the pid and start time recorded at spawn, never by a search.

HTTP interface (internal network only, no published port):
  GET    /healthz
  POST   /runs?token=T&job=J&source=en&target=uk&startup=360&per_page=15&max_pages=400   body: the PDF bytes
         202 {"state": "running"} | 429 when every slot is taken | 400 without a token
  GET    /runs/T          {"state": "running"|"done"|"failed", "code": ..., "pages": N, "pid": N}
                          of a done run also "kept_lines": [[line, ...] per paragraph], the input lines that
                          still stand in the output, or null when that could not be measured
  GET    /runs/T/output   the translated PDF of a done run
  DELETE /runs/T          ends the child of the run (if still alive) and removes its files

The command it runs comes from the environment of the service (nothing here knows PDF):
  PDF_ENGINE_COMMAND   JSON array; "{input}", "{outdir}", "{source}", "{target}" are replaced
  PDF_INSPECT_COMMAND  JSON array; "{input}" is replaced; prints {"pages", "corrupt", "encrypted", "has_text"}
"""
import hashlib
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import unicodedata
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

WORK_DIR = os.environ.get("PDF_WORK_DIR", "/work")
MAX_RUNS = int(os.environ.get("PDF_MAX_RUNS", "1"))
MAX_BODY = int(os.environ.get("PDF_MAX_BODY_BYTES", str(64 * 1024 * 1024)))
LISTEN = os.environ.get("PDF_LISTEN", "0.0.0.0:8090")
TOKEN_CHARS = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")

ENGINE_COMMAND = json.loads(os.environ.get("PDF_ENGINE_COMMAND", "null") or "null")
INSPECT_COMMAND = json.loads(os.environ.get("PDF_INSPECT_COMMAND", "null") or "null")


def refuse_to_start():
    """A configuration without an explicit translator setting does not start (the engine would use a hosted one)."""
    if not ENGINE_COMMAND or not isinstance(ENGINE_COMMAND, list):
        sys.exit("PDF_ENGINE_COMMAND is not set: refusing to start")
    joined = " ".join(ENGINE_COMMAND)
    if "--clitranslator" not in joined:
        sys.exit("PDF_ENGINE_COMMAND selects no translator: refusing to start")
    if not INSPECT_COMMAND:
        sys.exit("PDF_INSPECT_COMMAND is not set: refusing to start")


def proc_start_time(pid):
    """The start time of a process in clock ticks since boot (field 22 of /proc/<pid>/stat), or None."""
    try:
        with open("/proc/%d/stat" % pid, "rb") as handle:
            data = handle.read().decode("utf-8", "replace")
        return int(data[data.rindex(")") + 2:].split()[19])
    except (OSError, ValueError, IndexError):
        return None


class Run:
    def __init__(self, token, job):
        self.token = token
        self.job = job
        self.state = "running"
        self.code = None
        self.pages = None
        self.pid = None
        self.start_time = None
        self.process = None
        self.dir = os.path.join(WORK_DIR, token)
        self.output = None
        self.kept_lines = None
        self.aborted = False
        self.lock = threading.RLock()
        self.created = time.time()
        self.finished = None
        self.touched = None
        self.reaped = False

    def touch(self):
        """A worker asked about this run: it is alive and collecting, so the window restarts. False when the reaper has
        already decided to remove the run: the asker must be told the run is gone."""
        with self.lock:
            if self.reaped:
                return False
            self.touched = time.time()
            return True

    def idle_since(self):
        return max(self.finished or 0, self.touched or 0) or None

    def view(self):
        view = {"state": self.state, "code": self.code, "pages": self.pages, "pid": self.pid}
        if self.state == "done":
            view["kept_lines"] = self.kept_lines
        return view


RUNS = {}
RUNS_LOCK = threading.Lock()
SLOTS = threading.Semaphore(MAX_RUNS)


def end_child(run):
    """Ends the child of a run by its handle, only while the pid still has the start time recorded at spawn."""
    with run.lock:
        # Remembered before anything else, under the lock that authorizes a spawn: a run ended before its child exists
        # (still reading the file) must not start one afterwards.
        run.aborted = True
        process = run.process
        if process is None or process.poll() is not None:
            return "gone"
        if proc_start_time(run.pid) != run.start_time:
            return "lost"  # the pid belongs to another process now: kill nothing
        try:
            os.killpg(run.pid, signal.SIGKILL)
        except OSError:
            pass
        return "killed"


def log(event, run, **fields):
    """One JSON line on stdout per event of a run: ids and numbers only, never document text. The run is named by a
    digest of its token (the worker writes the same one), so the two logs line up and the token stays secret."""
    line = {"time": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "event": event, "job_id": run.job,
            "run_id": hashlib.sha256(run.token.encode("utf-8")).hexdigest()[:12]}
    line.update(fields)
    sys.stdout.write(json.dumps(line) + "\n")
    sys.stdout.flush()


def finish(run, state, code=None):
    with run.lock:
        if run.state == "running":
            run.state = state
            run.code = code
            run.finished = time.time()  # the collection window of a result is counted from here
            log("pdf_engine_run_ended", run, state=state, code=code, pages=run.pages, seconds=round(run.finished - run.created))


def inspect_pdf(path):
    command = [part.replace("{input}", path) for part in INSPECT_COMMAND]
    try:
        done = subprocess.run(command, capture_output=True, timeout=120)
        return json.loads(done.stdout.decode("utf-8", "replace").strip().splitlines()[-1])
    except Exception:  # an inspector that fails or prints nothing is a file it could not read
        return {"corrupt": True, "pages": 0, "encrypted": False, "has_text": False}


def text_lost(before, after):
    """True when a page of the input that had text has none in the output. The inspector reports `text_pages` (one
    boolean per page); without it the whole document counts as one page."""
    was = before.get("text_pages")
    now = after.get("text_pages")
    if not isinstance(was, list) or not isinstance(now, list) or len(was) != len(now):
        return bool(before.get("has_text")) and not after.get("has_text")
    if any(had and not has for had, has in zip(was, now)):
        return True
    # A page that keeps a heading and loses its body still has text: compare the amount, with a wide margin because a
    # translation is shorter or longer than its source (a page of at least MIN_CHARS must keep MIN_SHARE of it).
    chars_was = before.get("text_chars")
    chars_now = after.get("text_chars")
    if isinstance(chars_was, list) and isinstance(chars_now, list) and len(chars_was) == len(chars_now):
        return any(a >= MIN_CHARS and b < a * MIN_SHARE for a, b in zip(chars_was, chars_now))
    return False


MIN_CHARS = 100
MIN_SHARE = 0.2
WORD = re.compile(r"[^\W\d_]{2,}")
KEPT_SHARE = 0.8


def word_pairs(text):
    """The adjacent word pairs of a text, and its word when it has only one."""
    words = WORD.findall(unicodedata.normalize("NFKC", text).casefold())
    return words if len(words) == 1 else list(zip(words, words[1:]))


def kept_lines(before, after):
    """The lines of the input that still stand on the same page of the output, one list per paragraph that has any, or None
    when the inspector gave no lines.

    This is read from the two files, so a translator command that was killed, or ended before it recorded its call,
    cannot hide the text it left untranslated. The worker, which knows every answer of its bridge, decides which of the
    lines came from there (a name, a refused translation) and which never did. A line counts as standing when most of its
    word pairs do: the engine may break the lines of a paragraph anew."""
    was, now = before.get("text_lines"), after.get("text_lines")
    if not isinstance(was, list) or not isinstance(now, list) or len(was) != len(now):
        return None
    kept = []
    for paragraphs, output in zip(was, now):
        text = "\n".join(line for lines in output for line in lines)
        standing = set(word_pairs(text)) | set(WORD.findall(unicodedata.normalize("NFKC", text).casefold()))

        def stands(line):
            pairs = word_pairs(line)
            return bool(pairs) and sum(pair in standing for pair in pairs) >= KEPT_SHARE * len(pairs)

        kept.extend(found for found in ([line for line in lines if stands(line)] for lines in paragraphs) if found)
    return kept


def work(run, params):
    try:
        with run.lock:
            if run.aborted:  # removed before its work began: no directory, no child
                return finish(run, "failed", "pdf_engine_aborted")
        os.makedirs(run.dir, exist_ok=True)
        source = os.path.join(run.dir, "input.pdf")
        outdir = os.path.join(run.dir, "out")
        os.makedirs(outdir, exist_ok=True)
        with open(source, "wb") as handle:
            handle.write(params["body"])
        info = inspect_pdf(source)
        if info.get("encrypted"):
            return finish(run, "failed", "pdf_encrypted")
        if info.get("corrupt"):
            return finish(run, "failed", "pdf_corrupt")
        pages = int(info.get("pages") or 0)
        run.pages = pages
        if pages < 1:
            return finish(run, "failed", "pdf_corrupt")
        if pages > params["max_pages"]:
            return finish(run, "failed", "pdf_too_many_pages")
        if not info.get("has_text"):
            return finish(run, "failed", "pdf_scanned")
        deadline = params["startup"] + pages * params["per_page"]
        log("pdf_engine_run_started", run, pages=pages, deadline_s=deadline)
        command = [
            part.replace("{input}", source).replace("{outdir}", outdir)
            .replace("{source}", params["source"]).replace("{target}", params["target"])
            for part in ENGINE_COMMAND
        ]
        env = dict(os.environ)
        env["PDF_RUN_TOKEN"] = run.token
        env["PDF_RUN_DIR"] = run.dir
        with run.lock:
            if run.aborted:
                return finish(run, "failed", "pdf_engine_aborted")
            process = subprocess.Popen(
                command, env=env, cwd=run.dir, start_new_session=True,
                stdout=open(os.path.join(run.dir, "engine.log"), "wb"), stderr=subprocess.STDOUT)
            run.process = process
            run.pid = process.pid
            run.start_time = proc_start_time(process.pid)
        try:
            process.wait(timeout=deadline)
        except subprocess.TimeoutExpired:
            end_child(run)
            process.wait()
            return finish(run, "failed", "pdf_engine_timeout")
        if run.aborted:
            return finish(run, "failed", "pdf_engine_aborted")
        # The exit code is not the result: the engine exits 0 on every failure. Only the output file counts.
        outputs = sorted(name for name in os.listdir(outdir) if name.endswith(".pdf") and ".dual." not in name)
        if not outputs:
            return finish(run, "failed", "pdf_engine_failed")
        produced = os.path.join(outdir, outputs[0])
        check = inspect_pdf(produced)
        if check.get("corrupt") or int(check.get("pages") or 0) != pages:
            return finish(run, "failed", "pdf_output_invalid")
        # A page of the input that had text must still have text in the output (a page that was scanned may stay empty).
        if text_lost(info, check):
            return finish(run, "failed", "pdf_output_invalid")
        # A string the translator command could not get answered stays in its source language in an otherwise readable
        # file: such a run is not a result, and the worker may ask again.
        failures = os.path.join(run.dir, "translator-pending")
        if os.path.isdir(failures) and os.listdir(failures):
            return finish(run, "failed", "pdf_translator_failed")
        run.kept_lines = kept_lines(info, check)
        run.output = produced
        finish(run, "done")
    except Exception as error:  # nothing may leave a run in `running` with no child
        sys.stderr.write("run %s failed: %r\n" % (run.token, error))
        finish(run, "failed", "pdf_engine_failed")
    finally:
        if run.aborted:  # a removal that came while this thread still wrote: its files go too
            shutil.rmtree(run.dir, ignore_errors=True)
        SLOTS.release()


REAP_AGE_S = float(os.environ.get("PDF_REAP_AGE_S", "3600"))


def reap_old(max_age=REAP_AGE_S):
    """Runs nobody collected (a worker that died after the run finished) are removed after an hour."""
    with RUNS_LOCK:
        old = [run.token for run in RUNS.values() if run.state != "running" and run.idle_since() is not None and time.time() - run.idle_since() > max_age]
    for token in old:
        reap_if_idle(token, max_age)


def reap_if_idle(token, max_age=REAP_AGE_S):
    """Removes a finished run only if it is still unasked for. The decision and the mark that ends the run's life are
    made under the run's own lock, the one `touch` takes, so a worker that asks in between either renews the run
    before the decision or learns that it is gone."""
    with RUNS_LOCK:
        run = RUNS.get(token)
    if run is None:
        return False
    with run.lock:
        idle = run.idle_since()
        if run.state == "running" or idle is None or time.time() - idle <= max_age:
            return False
        run.reaped = True
    return remove(token)


def reap_job(job, keep):
    """A new run of a job ends the child of every earlier run of the same job (an earlier attempt of the item)."""
    with RUNS_LOCK:
        others = [run for run in RUNS.values() if run.job == job and run.token != keep]
    for run in others:
        remove(run.token)
    return len(others)


def remove(token):
    with RUNS_LOCK:
        run = RUNS.pop(token, None)
    if run is None:
        return False
    end_child(run)
    shutil.rmtree(run.dir, ignore_errors=True)
    return True


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def send(self, status, body=b"", content_type="application/json"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def token_of(self, path):
        parts = path.strip("/").split("/")
        return parts[1] if len(parts) >= 2 and parts[0] == "runs" else None

    def do_GET(self):
        url = urlparse(self.path)
        if url.path == "/healthz":
            return self.send(200, {"status": "ok"})
        token = self.token_of(url.path)
        run = RUNS.get(token) if token else None
        if run is None:
            return self.send(404, {"error": "unknown run"})
        if not run.touch():
            return self.send(404, {"error": "unknown run"})
        if url.path.endswith("/output"):
            if run.state != "done" or run.output is None:
                return self.send(409, {"error": "no output"})
            try:
                with open(run.output, "rb") as handle:
                    body = handle.read()
            except OSError:  # removed between the lookup and the open
                return self.send(404, {"error": "unknown run"})
            return self.send(200, body, "application/pdf")
        return self.send(200, run.view())

    def do_DELETE(self):
        token = self.token_of(urlparse(self.path).path)
        if not token or not remove(token):
            return self.send(404, {"error": "unknown run"})
        return self.send(200, {"state": "removed"})

    def do_POST(self):
        url = urlparse(self.path)
        if url.path != "/runs":
            return self.send(404, {"error": "not found"})
        query = {key: values[0] for key, values in parse_qs(url.query).items()}
        token = query.get("token", "")
        if not token or not set(token) <= TOKEN_CHARS or len(token) > 80:
            return self.send(400, {"error": "a run needs a token"})
        job = query.get("job", "")
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return self.send(400, {"error": "bad body size"})
        body = self.rfile.read(length)
        with RUNS_LOCK:
            known = RUNS.get(token)
        if known is not None:
            return self.send(202, known.view())  # the same request again: the same run
        reap_old()
        reaped = reap_job(job, token)
        # The slot of an earlier run of this job is freed when its child is gone: wait for that, no longer.
        if not SLOTS.acquire(timeout=5 if reaped else 0):
            return self.send(429, {"error": "every slot is taken"})
        run = Run(token, job)
        with RUNS_LOCK:
            RUNS[token] = run
        params = {
            "body": body,
            "source": query.get("source", "en"),
            "target": query.get("target", "uk"),
            "startup": float(query.get("startup", "360")),
            "per_page": float(query.get("per_page", "15")),
            "max_pages": int(query.get("max_pages", "400")),
        }
        threading.Thread(target=work, args=(run, params), daemon=True).start()
        return self.send(202, run.view())


def main():
    refuse_to_start()
    # The work directory is cleared at start: when the container restarts, its children died with it.
    shutil.rmtree(WORK_DIR, ignore_errors=True)
    os.makedirs(WORK_DIR, exist_ok=True)
    host, port = LISTEN.rsplit(":", 1)
    server = ThreadingHTTPServer((host, int(port)), Handler)
    server.daemon_threads = True
    server.serve_forever()


if __name__ == "__main__":
    main()
