"""Review round 1 of DT-015: running the memo probe must not destroy or silently replace its committed result.

Each test fails on aae3a2d for the reason named in its docstring.
"""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

PROBE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class RunAgainstTheCommittedResult(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.probe = os.path.join(self.tmp.name, "memo-duplicates")
        shutil.copytree(PROBE, self.probe, ignore=shutil.ignore_patterns("__pycache__", "tests"))
        self.result = os.path.join(self.probe, "output", "results.tsv")
        with open(self.result, encoding="utf-8") as f:
            self.committed = f.read()

    def run_probe(self):
        return subprocess.run(["bash", os.path.join(self.probe, "run.sh")], capture_output=True, text=True,
                              timeout=60, env=dict(os.environ, PYTHON=sys.executable))

    def current(self):
        with open(self.result, encoding="utf-8") as f:
            return f.read()

    def test_failed_count_keeps_the_committed_result(self):
        """run.sh pipes count.py into `tee output/results.tsv`; tee truncates the file before count.py fails,
        so a run that finds no sample leaves an empty committed result (exit 2)."""
        shutil.rmtree(os.path.join(self.probe, "samples"))
        os.makedirs(os.path.join(self.probe, "samples"))
        proc = self.run_probe()
        self.assertNotEqual(proc.returncode, 0)
        self.assertEqual(self.current(), self.committed)

    def test_count_that_differs_from_the_committed_result_fails(self):
        """Record 0017 quotes 7 of 74 from output/results.tsv. On aae3a2d run.sh overwrites that file
        with whatever the samples now give and exits 0, so a drifted count is never reported."""
        with open(os.path.join(self.probe, "samples", "runbook.md"), "a", encoding="utf-8") as f:
            f.write("\nInstall the tool first.\n\nInstall the tool first.\n")
        proc = self.run_probe()
        self.assertNotEqual(proc.returncode, 0, "a count that no longer matches the committed result exited 0")


if __name__ == "__main__":
    unittest.main()
