"""Review round 1 of DT-015: properties the committed probe, its output and record 0016 must hold.

Each test fails on aae3a2d for the reason named in its docstring.
"""
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PROBE = os.path.dirname(HERE)
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(PROBE)))
sys.path.insert(0, PROBE)
import summarize  # noqa: E402

RECORD = os.path.join(ROOT, "docs", "adr", "0016-translation-engine.md")
ENGINE_FILES = {"LibreTranslate": "libretranslate", "Bergamot": "bergamot", "OPUS-MT": "opus-mt"}


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def record_rows(question_prefix):
    rows = {}
    for line in read(RECORD).splitlines():
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if len(cells) == 3 and cells[0].startswith(question_prefix):
            rows[cells[1]] = cells[2]
    return rows


class CommittedTableReader(unittest.TestCase):
    def test_committed_table_describes_the_committed_outputs_in_every_column(self):
        """output/results.tsv is the durable record of the run whose outputs are committed under samples/.
        On aae3a2d its latency column comes from a different run (the rerun written with OUT=<scratch>),
        because run.sh writes output/results.tsv from $OUT; --check skips that column, so nothing sees it."""
        rows = summarize.build_rows(os.path.join(PROBE, "samples", "passages.json"), os.path.join(PROBE, "samples"))
        committed = read(os.path.join(PROBE, "output", "results.tsv"))
        self.assertEqual(committed, summarize.format_table(rows))


class RecordLatencyReader(unittest.TestCase):
    def test_quoted_time_per_passage_contains_every_uncached_call(self):
        """Record 0016 Q3 quotes a time per passage. Where the second call came back from the server's cache
        (under 10 ms, which the record itself names a cache), the mean of the two calls is not a time per
        passage. The quoted range must contain every first (uncached) call of the committed outputs.
        On aae3a2d LibreTranslate is quoted at 0.7 to 3.7 s while a first call took 7.374 s."""
        quoted = record_rows("Q3 time per passage")
        self.assertIn("LibreTranslate", quoted)
        for label, engine in ENGINE_FILES.items():
            data = json.loads(read(os.path.join(PROBE, "samples", f"out-{engine}.json")))
            if not any(r["latency_s"][1] < 0.01 for r in data["results"]):
                continue
            low, high = (float(x) for x in re.match(r"([\d.]+) to ([\d.]+) s", quoted[label]).groups())
            for r in data["results"]:
                first = r["latency_s"][0]
                self.assertTrue(low - 0.05 <= first <= high + 0.05,
                                f"{label} {r['passage']} {r['target']}: first call {first} s outside quoted {quoted[label]}")


class RecordRowsMatchTheProbe(unittest.TestCase):
    def test_fresh_container_rows_name_only_engines_the_probe_runs_in_a_container(self):
        """Record 0016 Q2 reads 'same output across fresh containers' for all three engines.
        run.sh starts a container only for LibreTranslate; Bergamot and OPUS-MT run in a venv."""
        script = read(os.path.join(PROBE, "run.sh"))
        for label in record_rows("Q2 same output across fresh containers"):
            fn = {"LibreTranslate": "run_libretranslate", "Bergamot": "run_bergamot", "OPUS-MT": "run_opus_mt"}[label]
            body = re.search(r"^%s\(\) \{\n(.*?)^\}" % fn, script, re.S | re.M).group(1)
            self.assertIn("docker run", body, f"{label} is quoted as run in fresh containers, but {fn} starts none")

    def test_table_break_weakness_names_every_engine_whose_text_mode_lost_the_separator(self):
        """Record 0016 'Weaknesses with owners' says Markdown tables broke in plain-text mode for
        LibreTranslate and OPUS-MT. The committed table shows Bergamot lost |---|---|---| too, in both targets."""
        text = read(RECORD)
        bullet = next(line for line in text.splitlines() if line.startswith("- Markdown tables broken"))
        table = read(os.path.join(PROBE, "output", "results.tsv")).splitlines()[1:]
        broken = {row.split("\t")[0] for row in table
                  if row.split("\t")[3] == "text" and "|---|---|---|" in row.split("\t")[6]}
        self.assertTrue(broken)
        names = {v: k for k, v in ENGINE_FILES.items()}
        for engine in sorted(broken):
            self.assertIn(names[engine], bullet)

    def test_record_links_the_saved_output_of_the_refused_caption_requests(self):
        """Ticket DT-015 Test plan: 'Here the record links the saved output of the three refused requests.'
        Record 0016 states the three HTTP 429 refusals but links no saved output; DECISIONS.md, which it
        links, restates the claim in prose and is not the saved output, so it does not count."""
        text = read(RECORD)
        linked = re.findall(r"`([^`]+)`", text) + re.findall(r"\]\(([^)]+)\)", text)
        prose = {os.path.join(ROOT, "DECISIONS.md"), os.path.join(ROOT, "README.md"), RECORD}
        hits = []
        for link in linked:
            for base in (os.path.dirname(RECORD), ROOT):
                path = os.path.normpath(os.path.join(base, link))
                if path not in prose and os.path.isfile(path) and "429" in read(path):
                    hits.append(link)
        self.assertTrue(hits, "no linked file in record 0016 holds the saved 429 output")


class Fragments(unittest.TestCase):
    def test_fragments_start_with_a_section_line_naming_a_root_heading(self):
        """docs/backlog/README.md: 'The first line of a ticket's fragment is `section: <a second-level heading
        of the root file>` or `section: none`'. Both DT-015 fragments start with a third-level heading."""
        for folder, root_file in (("decisions", "DECISIONS.md"), ("prompts", "PROMPTS.md")):
            first = read(os.path.join(ROOT, "docs", folder, "DT-015.md")).splitlines()[0]
            m = re.fullmatch(r"section: (.+)", first)
            self.assertIsNotNone(m, f"docs/{folder}/DT-015.md first line: {first!r}")
            if m.group(1) != "none":
                self.assertIn("## " + m.group(1), read(os.path.join(ROOT, root_file)).splitlines())


class _FakeLibreTranslate(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _send(self, body):
        data = json.dumps(body).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self._send([] if self.path.startswith("/languages") else {"status": "ok"})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self._send({"translatedText": body["q"]})


def _stub(folder, name, text):
    path = os.path.join(folder, name)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    os.chmod(path, os.stat(path).st_mode | stat.S_IXUSR)


class RerunAgainstTheCommittedRun(unittest.TestCase):
    """A rerun of run.sh in a fresh container is how a reader reproduces Q1/Q2 of record 0016.
    Here the engine returns the source text unchanged, so the rerun differs from the committed run."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.probe = os.path.join(self.tmp.name, "probe")
        shutil.copytree(PROBE, self.probe, ignore=shutil.ignore_patterns("__pycache__", "tests"))
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _FakeLibreTranslate)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        bin_dir = os.path.join(self.tmp.name, "bin")
        os.makedirs(bin_dir)
        _stub(bin_dir, "docker", "#!/bin/sh\ncase \"$1\" in\n"
              "  run) echo fakecid ;;\n"
              "  port) echo \"127.0.0.1:%d\" ;;\n"
              "  image) echo sha256:fake ;;\n"
              "  exec) echo 'abc  ./x/model.bin' ;;\n"
              "esac\nexit 0\n" % self.server.server_address[1])
        _stub(bin_dir, "curl", "#!/bin/sh\nexit 0\n")
        self.scratch = os.path.join(self.tmp.name, "scratch")
        os.makedirs(self.scratch)
        env = dict(os.environ, PATH=bin_dir + os.pathsep + os.environ.get("PATH", ""),
                   ENGINES="libretranslate", PYTHON=sys.executable, TMPDIR=self.scratch, LT_WAIT_S="5")
        env.pop("WORK", None)
        self.before = {rel: read(os.path.join(self.probe, rel))
                       for rel in ("samples/out-libretranslate.json", "output/results.tsv")}
        self.proc = subprocess.run(["bash", os.path.join(self.probe, "run.sh")], env=env,
                                   capture_output=True, text=True, timeout=120)

    def test_rerun_does_not_overwrite_the_committed_run(self):
        """On aae3a2d run.sh writes the rerun over samples/out-libretranslate.json (OUT defaults to samples)
        and over output/results.tsv, so the committed evidence of the record is gone after one rerun."""
        for rel, text in self.before.items():
            self.assertEqual(read(os.path.join(self.probe, rel)), text, f"{rel} was overwritten by the rerun")

    def test_rerun_that_differs_from_the_committed_run_fails(self):
        """A2: the comparison with the committed table reports a changed number and exits non-zero.
        On aae3a2d run.sh never compares; it exits 0 whatever the rerun produced."""
        self.assertNotEqual(self.proc.returncode, 0, self.proc.stdout[-2000:] + self.proc.stderr[-2000:])

    def test_run_without_work_leaves_no_scratch_behind(self):
        """run.sh creates WORK with mktemp -d when it is not given and never removes it; a real run leaves
        the two venvs and the model files there (2.4 GB measured in review), once per run."""
        self.assertEqual(os.listdir(self.scratch), [])


if __name__ == "__main__":
    unittest.main()
