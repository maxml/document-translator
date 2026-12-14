import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import probe  # noqa: E402

PASSAGES = {
    "schema": 1, "source": "en", "targets": ["uk", "de"],
    "passages": [
        {"id": "A", "format": "text", "text": "hello", "numbers": [], "names": []},
        {"id": "B", "format": "html", "text": "<p>hi</p>", "numbers": [], "names": []},
    ],
}


class FakeEngine:
    name = "fake"

    def __init__(self, html=True, fail_on=None, varying=False):
        self.html, self.fail_on, self.varying, self.calls = html, fail_on, varying, 0

    def supports(self, fmt):
        return fmt == "text" or self.html

    def info(self):
        return {"version": "1", "keep": "engine"}

    def translate(self, text, source, target, fmt):
        self.calls += 1
        if self.fail_on and (target, text) == self.fail_on:
            raise RuntimeError("boom")
        return f"{text}|{target}" + (f"|{self.calls}" if self.varying else "")


class ProbeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.passages = os.path.join(self.tmp.name, "passages.json")
        with open(self.passages, "w", encoding="utf-8") as f:
            json.dump(PASSAGES, f)
        self.out = os.path.join(self.tmp.name, "nested", "out-fake.json")

    def run_probe(self, engine, *extra):
        buf = io.StringIO()
        with mock.patch.object(probe, "make_engine", return_value=engine), contextlib.redirect_stdout(buf):
            code = probe.main(["fake", "--passages", self.passages, "--out", self.out, *extra])
        with open(self.out, encoding="utf-8") as f:
            return code, json.load(f), buf.getvalue()

    def test_two_calls_per_passage_and_target(self):
        engine = FakeEngine()
        code, doc, printed = self.run_probe(engine)
        self.assertEqual(code, 0)
        self.assertEqual(engine.calls, 8)
        self.assertEqual([(r["passage"], r["target"]) for r in doc["results"]],
                         [("A", "uk"), ("A", "de"), ("B", "uk"), ("B", "de")])
        first = doc["results"][0]
        self.assertEqual(set(first), {"passage", "target", "format", "latency_s", "output", "output_second_call", "error"})
        self.assertEqual(len(first["latency_s"]), 2)
        self.assertEqual(first["output"], "hello|uk")
        self.assertIn("identical=True", printed)

    def test_unsupported_format_is_left_out(self):
        _, doc, _ = self.run_probe(FakeEngine(html=False))
        self.assertEqual({r["passage"] for r in doc["results"]}, {"A"})

    def test_differing_outputs_are_recorded_as_such(self):
        _, doc, printed = self.run_probe(FakeEngine(varying=True))
        r = doc["results"][0]
        self.assertNotEqual(r["output"], r["output_second_call"])
        self.assertIn("identical=False", printed)

    def test_failed_call_is_recorded_and_does_not_stop_the_run(self):
        code, doc, _ = self.run_probe(FakeEngine(fail_on=("de", "hello")))
        self.assertEqual(code, 0)
        failed = [r for r in doc["results"] if r["error"]]
        self.assertEqual([(r["passage"], r["target"]) for r in failed], [("A", "de")])
        self.assertIsNone(failed[0]["output"])
        self.assertEqual(len(doc["results"]), 4)

    def test_exit_code_is_one_when_every_result_failed(self):
        class Broken(FakeEngine):
            def translate(self, *a):
                raise RuntimeError("down")
        code, doc, _ = self.run_probe(Broken())
        self.assertEqual(code, 1)
        self.assertTrue(all(r["error"] for r in doc["results"]))

    def test_info_pairs_win_and_keys_are_sorted(self):
        _, doc, _ = self.run_probe(FakeEngine(), "--info", "version=2", "--info", "image=abc")
        self.assertEqual(doc["engine_info"], {"image": "abc", "keep": "engine", "version": "2"})
        self.assertEqual(list(doc["engine_info"]), sorted(doc["engine_info"]))
        self.assertEqual(doc["engine"], "fake")

    def test_info_without_equals_is_an_error(self):
        with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
            probe.parse_args(["fake", "--passages", "p", "--out", "o", "--info", "novalue"])


if __name__ == "__main__":
    unittest.main()
