"""Review round 2 of DT-015: what the round 1 fixes moved.

A rerun must report a difference from the committed run whenever the engine's output text or the
engine's identity (model files) changed, not only when the summary table changed. The latency the
record quotes must be translation time, not the one-time model load inside the first call.
Each test fails on 2ced778 for the reason in its docstring; the control test passes.
"""
import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
PROBE = os.path.dirname(HERE)
sys.path.insert(0, PROBE)
import engines  # noqa: E402
import probe  # noqa: E402


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


class _Server(BaseHTTPRequestHandler):
    answers = {}
    suffix = ""

    def log_message(self, *args):
        pass

    def _send(self, body):
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.startswith("/languages"):
            self._send([{"code": c} for c in ("de", "en", "uk")])
        else:
            self._send({"status": "ok"})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        text = self.answers[(body["q"], body["target"], body["format"])]
        self._send({"translatedText": text + self.suffix})


def _stub(folder, name, text):
    path = os.path.join(folder, name)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)


class RerunAgainstCommittedEvidence(unittest.TestCase):
    """The fake server answers with the committed LibreTranslate outputs. The copy of the committed
    output file is given the fake container's image id and model hash, so the control rerun is
    identical to the committed run in everything; each test then changes one thing."""

    MODELS_LINE = "abc  ./translate-en_uk/model/model.bin"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.probe = os.path.join(self.tmp.name, "probe")
        shutil.copytree(PROBE, self.probe, ignore=shutil.ignore_patterns("__pycache__", "tests"))
        out_path = os.path.join(self.probe, "samples", "out-libretranslate.json")
        committed = json.loads(read(out_path))
        passages = {p["id"]: p for p in json.loads(read(os.path.join(self.probe, "samples", "passages.json")))["passages"]}
        answers = {(passages[r["passage"]]["text"], r["target"], r["format"]): r["output"] for r in committed["results"]}
        committed["engine_info"]["image_id"] = "sha256:fake"
        committed["engine_info"]["models_sha256"] = hashlib.sha256((self.MODELS_LINE + "\n").encode()).hexdigest()
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(committed, f, indent=2, ensure_ascii=False)
            f.write("\n")
        handler = type("H", (_Server,), {"answers": answers, "suffix": ""})
        self.handler = handler
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.bin = os.path.join(self.tmp.name, "bin")
        os.makedirs(self.bin)
        self.before = {rel: read(os.path.join(self.probe, rel))
                       for rel in ("samples/out-libretranslate.json", "output/results.tsv")}

    def rerun(self, models_line=None):
        _stub(self.bin, "docker", "#!/bin/sh\ncase \"$1\" in\n"
              "  run) echo fakecid ;;\n"
              "  port) echo \"127.0.0.1:%d\" ;;\n"
              "  image) echo sha256:fake ;;\n"
              "  exec) echo '%s' ;;\n"
              "esac\nexit 0\n" % (self.server.server_address[1], models_line or self.MODELS_LINE))
        _stub(self.bin, "curl", "#!/bin/sh\nexit 0\n")
        env = dict(os.environ, PATH=self.bin + os.pathsep + os.environ.get("PATH", ""),
                   ENGINES="libretranslate", PYTHON=sys.executable, LT_WAIT_S="5",
                   TMPDIR=self.tmp.name)
        env.pop("WORK", None)
        env.pop("OUT", None)
        proc = subprocess.run(["bash", os.path.join(self.probe, "run.sh")], env=env,
                              capture_output=True, text=True, timeout=120)
        for rel, text in self.before.items():
            self.assertEqual(read(os.path.join(self.probe, rel)), text, rel + " changed without --update")
        return proc

    def test_control_identical_rerun_matches(self):
        """Control: everything equal to the committed run, so the rerun must exit 0. Passes on 2ced778;
        it shows the two tests below are red for their own change and not for the harness."""
        proc = self.rerun()
        self.assertEqual(proc.returncode, 0, proc.stdout[-1500:] + proc.stderr[-1500:])

    def test_changed_output_text_is_reported(self):
        """Record 0016 Q2 claims the same output text in a second run, and run.sh is now the way to
        reproduce it. Here every output gets one extra word that keeps every number and name, so the
        summary table is unchanged. On 2ced778 run.sh compares only the table and prints
        'rerun matches the committed run', exit 0."""
        self.handler.suffix = " extra"
        proc = self.rerun()
        self.assertNotEqual(proc.returncode, 0, proc.stdout[-1500:])

    def test_changed_model_files_are_reported(self):
        """The determinism scope of 0016 is 'the same image digest, the same model files and the same
        input'. Here the container's model files hash differently and the outputs are the same; a rerun
        on other model files is not the committed run. On 2ced778 engine_info is not compared, exit 0."""
        proc = self.rerun(models_line="abd  ./translate-en_uk/model/model.bin")
        self.assertNotEqual(proc.returncode, 0, proc.stdout[-1500:])


class LatencyExcludesModelLoading(unittest.TestCase):
    def test_first_call_latency_is_translation_time_not_model_load(self):
        """0016 Q3 now quotes the first call of each passage (OPUS-MT 5.7 to 89.2 s). OpusMtEngine loads
        its model inside translate(), so the first timed call of each language pair also holds the
        model download and load: committed P1_prose first calls 76.6 s and 89.2 s against 3.4 s and
        2.5 s for the second call. Here loading takes 0.5 s and translating nothing; the latency the
        probe records for the first passage must not contain the load."""
        def slow_load(*args, **kwargs):
            time.sleep(0.5)
            return fake_model

        fake_tok = mock.MagicMock(return_value={"input_ids": [[1]]})
        fake_tok.batch_decode.return_value = ["x"]
        fake_model = mock.MagicMock()
        fake_model.generate.return_value = [[1]]
        transformers = types.SimpleNamespace(
            MarianTokenizer=types.SimpleNamespace(from_pretrained=lambda *a, **k: fake_tok),
            MarianMTModel=types.SimpleNamespace(from_pretrained=slow_load), __version__="0")
        torch = types.SimpleNamespace(set_num_threads=lambda n: None, __version__="0")
        with mock.patch.dict(sys.modules, {"transformers": transformers, "torch": torch}):
            engine = engines.make_engine("opus-mt")
            row = probe.run_passage(engine, {"id": "P", "format": "text", "text": "hi"}, "en", "uk")
        self.assertIsNone(row["error"])
        self.assertLess(row["latency_s"][0], 0.25, "first-call latency includes the 0.5 s model load")


if __name__ == "__main__":
    unittest.main()
