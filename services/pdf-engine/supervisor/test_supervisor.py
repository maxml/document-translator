"""Tests of the supervisor's rules, with the engine stand-in (no engine image, no network, no database).

Run: python3 -m unittest services/pdf-engine/supervisor/test_supervisor.py
"""
import os
import shutil
import sys
import tempfile
import time
import unittest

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
        run.touch()  # a worker asks about the run: it is collecting, the window restarts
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


def tearDownModule():
    shutil.rmtree(WORK, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
