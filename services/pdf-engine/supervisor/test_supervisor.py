"""Tests of the supervisor's rules, with the engine stand-in (no engine image, no network, no database).

Run: python3 -m unittest services/pdf-engine/supervisor/test_supervisor.py
"""
import http.server
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = tempfile.mkdtemp(prefix="pdf-supervisor-test-")
STAND_IN = os.path.join(HERE, "stand_in.py")

# The module reads its settings when it is imported.
os.environ["PDF_WORK_DIR"] = WORK
os.environ["PDF_REAP_AGE_S"] = "2"
os.environ["PDF_ENGINE_COMMAND"] = (
    '["python3", "%s", "engine", "--clitranslator", "--clitranslator-command", "cat", "--clitranslator-timeout", "30", '
    '"--lang-in", "{source}", "--lang-out", "{target}", "--output", "{outdir}", "{input}"]' % STAND_IN
)
os.environ["PDF_INSPECT_COMMAND"] = '["python3", "%s", "inspect", "{input}"]' % STAND_IN
sys.path.insert(0, HERE)
import supervisor  # noqa: E402


def pdf(*pages):
    objects, kids = [], []
    for i, strings in enumerate(pages):
        text = "\n".join("BT /F1 12 Tf 72 %d Td (%s) Tj ET" % (720 - j * 20, s) for j, s in enumerate(strings))
        kids.append("%d 0 R" % (10 + i * 2))
        objects.append("%d 0 obj << /Type /Page /Parent 2 0 R /Contents %d 0 R >> endobj" % (10 + i * 2, 11 + i * 2))
        objects.append("%d 0 obj << /Length %d >> stream\n%s\nendstream endobj" % (11 + i * 2, len(text), text))
    return (
        "%%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [%s] /Count %d >> endobj\n%s\n"
        "trailer << /Root 1 0 R >>\n%%%%EOF\n" % (" ".join(kids), len(pages), "\n".join(objects))
    ).encode()


def params(body, startup=20.0):
    return {"body": body, "source": "en", "target": "uk", "startup": startup, "per_page": 5.0, "max_pages": 400}


def new_run(token, job="job"):
    """A run as the HTTP handler makes it: slot taken, registered."""
    assert supervisor.SLOTS.acquire(timeout=0)
    run = supervisor.Run(token, job)
    with supervisor.RUNS_LOCK:
        supervisor.RUNS[token] = run
    return run


class SupervisorRules(unittest.TestCase):
    def setUp(self):
        for key in ("STAND_IN_MODE", "STAND_IN_DELAY_S", "STAND_IN_MODE_FILE"):
            os.environ.pop(key, None)

    def tearDown(self):
        for token in list(supervisor.RUNS):
            supervisor.remove(token)
        os.environ.pop("STAND_IN_MODE", None)
        os.environ.pop("STAND_IN_DELAY_S", None)

    def http_get(self, path):
        """The status code of a GET against the real request handler, served on a free port for the test."""
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), supervisor.Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            with urllib.request.urlopen("http://127.0.0.1:%d%s" % (server.server_address[1], path), timeout=10) as answer:
                return answer.status
        except urllib.error.HTTPError as error:
            return error.code
        finally:
            server.shutdown()
            server.server_close()

    def slot_is_free(self):
        if supervisor.SLOTS.acquire(timeout=0):
            supervisor.SLOTS.release()
            return True
        return False

    def test_a_run_removed_before_its_work_starts_never_spawns_a_child(self):
        os.environ["STAND_IN_MODE"] = "hang"
        run = new_run("removed-first")
        self.assertTrue(supervisor.remove("removed-first"))  # no child exists yet: the removal must still be remembered
        started = time.time()
        supervisor.work(run, params(pdf(["Hello"]), startup=3.0))
        self.assertIsNone(run.process, "a child was spawned for a run that was removed")
        self.assertEqual((run.state, run.code), ("failed", "pdf_engine_aborted"))
        self.assertTrue(self.slot_is_free())
        self.assertFalse(os.path.exists(run.dir), "the files of a removed run were left behind")
        self.assertLess(time.time() - started, 2.5)

    def test_a_run_logs_its_start_and_its_end_with_ids_and_numbers_and_no_document_text(self):
        import contextlib
        import hashlib
        import io
        import json
        out = io.StringIO()
        run = new_run("logged-run", job="job-42")
        with contextlib.redirect_stdout(out):
            supervisor.work(run, params(pdf(["Confidential sentence one"], ["Second page text"])))
        lines = [json.loads(line) for line in out.getvalue().splitlines()]
        self.assertEqual([line["event"] for line in lines], ["pdf_engine_run_started", "pdf_engine_run_ended"])
        digest = hashlib.sha256(b"logged-run").hexdigest()[:12]
        for line in lines:
            self.assertEqual((line["job_id"], line["run_id"]), ("job-42", digest))
        self.assertEqual(lines[0]["pages"], 2)
        self.assertEqual((lines[1]["state"], lines[1]["code"], lines[1]["pages"]), ("done", None, 2))
        self.assertNotIn("Confidential", out.getvalue())
        self.assertNotIn("logged-run", out.getvalue())  # the token itself is never written

    def test_a_failed_run_logs_its_code(self):
        import contextlib
        import io
        import json
        out = io.StringIO()
        run = new_run("logged-fail", job="job-43")
        with contextlib.redirect_stdout(out):
            supervisor.work(run, params(b"not a pdf"))
        ended = [json.loads(line) for line in out.getvalue().splitlines()][-1]
        self.assertEqual((ended["event"], ended["state"], ended["code"]), ("pdf_engine_run_ended", "failed", "pdf_corrupt"))

    def test_an_output_that_lost_all_its_text_is_not_a_result(self):
        os.environ["STAND_IN_MODE"] = "blank_output"
        run = new_run("blank")
        supervisor.work(run, params(pdf(["Hello world"], ["Second page"])))
        self.assertEqual((run.state, run.code), ("failed", "pdf_output_invalid"))
        self.assertIsNone(run.output)

    def test_a_finished_run_is_kept_for_its_collection_window_counted_from_its_end(self):
        os.environ["STAND_IN_DELAY_S"] = "3"  # longer than the retention age (2 s): the run is old when it finishes
        run = new_run("slow-done")
        supervisor.work(run, params(pdf(["Hello world"])))
        self.assertEqual(run.state, "done")
        supervisor.reap_old()
        self.assertIn("slow-done", supervisor.RUNS, "a result nobody could have collected yet was removed")
        self.assertTrue(os.path.exists(run.output))
        time.sleep(1.5)
        asked = self.http_get("/runs/slow-done")  # a worker asks about the run: it is collecting, the window restarts
        self.assertEqual(asked, 200)
        time.sleep(1.0)  # 2.5 s after the end, 1.0 s after the ask
        supervisor.reap_old()
        self.assertIn("slow-done", supervisor.RUNS, "a run a worker is still asking about was removed")
        time.sleep(2.2)  # nobody asks any more: past the window
        supervisor.reap_old()
        self.assertNotIn("slow-done", supervisor.RUNS)

    def test_a_text_page_that_lost_its_text_is_not_a_result_but_a_scanned_page_may_stay_empty(self):
        os.environ["STAND_IN_MODE"] = "drop_second_page"
        run = new_run("partial")
        supervisor.work(run, params(pdf(["First page"], ["Second page"])))
        self.assertEqual((run.state, run.code), ("failed", "pdf_output_invalid"))
        os.environ["STAND_IN_MODE"] = ""
        mixed = new_run("mixed")
        supervisor.work(mixed, params(pdf(["First page"], [])))  # the second page has no text layer, as a scan
        self.assertEqual((mixed.state, mixed.code), ("done", None))

    def test_a_run_a_worker_is_asking_about_is_not_reaped_between_the_decision_and_the_removal(self):
        run = new_run("late-ask")
        supervisor.work(run, params(pdf(["Hello world"])))
        self.assertEqual(run.state, "done")
        time.sleep(2.2)  # past the window
        self.assertEqual(self.http_get("/runs/late-ask"), 200)  # the worker asks just before the reaper decides
        self.assertFalse(supervisor.reap_if_idle("late-ask"), "a run that was just asked about was removed")
        self.assertIn("late-ask", supervisor.RUNS)
        time.sleep(2.2)
        self.assertTrue(supervisor.reap_if_idle("late-ask"))
        self.assertFalse(run.touch(), "a worker asking after the removal decision must be told the run is gone")

    def test_a_page_that_keeps_its_heading_and_loses_its_body_is_not_a_result(self):
        os.environ["STAND_IN_MODE"] = "keep_headings"
        run = new_run("headings")
        body = "A long paragraph of the document that the engine must not drop. " * 3
        supervisor.work(run, params(pdf(["Title one", body], ["Title two", body])))
        self.assertEqual((run.state, run.code), ("failed", "pdf_output_invalid"))

    def test_a_translator_command_killed_before_it_reached_the_bridge_leaves_its_marker(self):
        quiet = socket.socket()  # takes the connection and never answers
        quiet.bind(("127.0.0.1", 0))
        quiet.listen(1)
        run_dir = tempfile.mkdtemp(prefix="cmd-", dir=WORK)
        env = dict(os.environ, PDF_BRIDGE_URL="http://127.0.0.1:%d" % quiet.getsockname()[1], PDF_RUN_TOKEN="t", PDF_RUN_DIR=run_dir)
        child = subprocess.Popen([sys.executable, os.path.join(HERE, "translate_cmd.py")], env=env, stdin=subprocess.PIPE, start_new_session=True)
        try:
            child.stdin.write(b"Hello")
            child.stdin.close()
            time.sleep(1.0)
        finally:
            os.killpg(child.pid, signal.SIGKILL)  # by the pid recorded at spawn
            child.wait()
            quiet.close()
        self.assertEqual(len(os.listdir(os.path.join(run_dir, "translator-pending"))), 1)

    def test_a_translator_command_that_cannot_record_its_call_does_not_make_it(self):
        quiet = socket.socket()
        quiet.bind(("127.0.0.1", 0))
        quiet.listen(1)
        quiet.settimeout(1.5)
        blocker = os.path.join(WORK, "a-file")
        open(blocker, "w").close()  # a run directory below a file cannot be created
        env = dict(os.environ, PDF_BRIDGE_URL="http://127.0.0.1:%d" % quiet.getsockname()[1], PDF_RUN_TOKEN="t", PDF_RUN_DIR=os.path.join(blocker, "x"))
        done = subprocess.run([sys.executable, os.path.join(HERE, "translate_cmd.py")], env=env, input=b"Hello", capture_output=True, timeout=20)
        try:
            quiet.accept()
            reached = True
        except socket.timeout:
            reached = False
        finally:
            quiet.close()
        self.assertEqual(done.returncode, 3)
        self.assertFalse(reached, "the command asked the bridge without a record of the call")

    def test_a_string_the_translator_command_could_not_get_answered_makes_the_run_no_result(self):
        # The bridge cannot be reached: the command fails before any bridge sees the string, the engine keeps the source.
        saved = (supervisor.ENGINE_COMMAND, os.environ.get("PDF_BRIDGE_URL"))
        supervisor.ENGINE_COMMAND = [
            "python3", STAND_IN, "engine", "--clitranslator", "--clitranslator-command",
            "python3 %s" % os.path.join(HERE, "translate_cmd.py"), "--clitranslator-timeout", "30",
            "--lang-in", "{source}", "--lang-out", "{target}", "--output", "{outdir}", "{input}",
        ]
        os.environ["PDF_BRIDGE_URL"] = "http://127.0.0.1:1"
        try:
            run = new_run("no-bridge")
            supervisor.work(run, params(pdf(["Hello world"])))
        finally:
            supervisor.ENGINE_COMMAND = saved[0]
            if saved[1] is None:
                os.environ.pop("PDF_BRIDGE_URL", None)
            else:
                os.environ["PDF_BRIDGE_URL"] = saved[1]
        self.assertEqual((run.state, run.code), ("failed", "pdf_translator_failed"))
        self.assertIsNone(run.output)

    def test_a_translated_text_pdf_is_a_result(self):
        run = new_run("plain")
        supervisor.work(run, params(pdf(["Hello world"], ["Second page"])))
        self.assertEqual((run.state, run.code), ("done", None))

    def test_a_done_run_names_the_lines_whose_translator_command_died_before_its_record(self):
        # A letter substitution stands for a translation; a command without its run directory ends at once, as
        # translate_cmd.py does, and leaves no marker.
        saved = supervisor.ENGINE_COMMAND
        supervisor.ENGINE_COMMAND = [
            'test -n "$PDF_RUN_DIR" && tr a-zA-Z n-za-mN-ZA-M' if part == "cat" else part for part in saved]
        pages = params(pdf(["Charge the battery", "Wear a helmet"], ["Quill", "Check the brakes"]))
        try:
            seen = {}
            for mode in ("", "lose_first_command", "lose_every_command"):
                os.environ["STAND_IN_MODE"] = mode
                run = new_run("kept-" + (mode or "none"))
                supervisor.work(run, pages)
                self.assertEqual(run.state, "done")
                seen[mode] = run.view()["kept_lines"]
        finally:
            supervisor.ENGINE_COMMAND = saved
        self.assertEqual(seen, {
            "": [],
            "lose_first_command": [["Charge the battery"]],
            "lose_every_command": [["Charge the battery"], ["Wear a helmet"], ["Quill"], ["Check the brakes"]],
        })

    def test_lines_are_compared_by_words_on_their_own_page_and_no_lines_is_no_measurement(self):
        paragraph = ["The queue holds every job", "until a worker is free"]
        before = {"text_lines": [[["Title here"], paragraph], [["Name"]]]}
        broken_anew = {"text_lines": [[["Titel hier"], ["The queue holds", "every job until a", "worker is free"]], [["Other"]]]}
        self.assertEqual(supervisor.kept_lines(before, broken_anew), [paragraph])
        self.assertEqual(supervisor.kept_lines(before, {"text_lines": [[["Name"]], [["x"]]]}), [])
        self.assertIsNone(supervisor.kept_lines(before, {}))

    def test_a_scan_has_its_own_answer_and_the_engine_is_not_started(self):
        run = new_run("scan")
        supervisor.work(run, params(pdf([], [])))
        self.assertEqual((run.state, run.code, run.process), ("failed", "pdf_scanned", None))


def tearDownModule():
    shutil.rmtree(WORK, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
