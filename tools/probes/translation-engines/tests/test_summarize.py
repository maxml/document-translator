import contextlib
import io
import json
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import summarize  # noqa: E402

PASSAGES = {
    "passages": [
        {"id": "P3", "format": "text", "text": "x", "numbers": ["8 GB", "1,250"], "names": ["Grafana", "Raspberry Pi 5"]},
        {"id": "P1", "format": "text", "text": "y", "numbers": [], "names": []},
    ]
}


def result(passage, first, second, latency=(1.0, 2.0), target="uk"):
    return {"passage": passage, "target": target, "format": "text", "latency_s": list(latency),
            "output": first, "output_second_call": second, "error": None}


class SummarizeTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dir = self.tmp.name
        self.passages = os.path.join(self.dir, "passages.json")
        with open(self.passages, "w", encoding="utf-8") as f:
            json.dump(PASSAGES, f)

    def write_out(self, name, engine, results):
        with open(os.path.join(self.dir, name), "w", encoding="utf-8") as f:
            json.dump({"engine": engine, "results": results}, f)

    def run_main(self, *args):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = summarize.main(["--passages", self.passages, "--samples", self.dir, *args])
        return code, buf.getvalue()

    def test_rows_report_identity_numbers_and_names(self):
        good = "8 GB, 1,250, Grafana, Raspberry Pi 5"
        self.write_out("out-a.json", "alpha", [
            result("P3", good, good),
            result("P3", "8 \N{CYRILLIC CAPITAL LETTER GHE}\N{CYRILLIC CAPITAL LETTER BE}, 1250, Grafana", "other", target="de"),
            result("P1", "text", None),
        ])
        rows = summarize.build_rows(self.passages, self.dir)
        self.assertEqual(rows[0], ["alpha", "P3", "uk", "text", "yes", "-", "-", "1.50"])
        self.assertEqual(rows[1][4:7], ["no", "8 GB;1,250", "Raspberry Pi 5"])
        self.assertEqual(rows[2][4], "error")

    def test_error_output_marks_numbers_and_names_as_error(self):
        self.write_out("out-a.json", "alpha", [result("P3", None, None)])
        row = summarize.build_rows(self.passages, self.dir)[0]
        self.assertEqual(row[4:7], ["error", "error", "error"])

    def test_files_are_read_in_sorted_order(self):
        self.write_out("out-b.json", "beta", [result("P1", "t", "t")])
        self.write_out("out-a.json", "alpha", [result("P1", "t", "t")])
        engines = [r[0] for r in summarize.build_rows(self.passages, self.dir)]
        self.assertEqual(engines, ["alpha", "beta"])

    def test_unknown_passage_id_stops(self):
        self.write_out("out-a.json", "alpha", [result("NOPE", "t", "t")])
        with self.assertRaises(SystemExit):
            summarize.build_rows(self.passages, self.dir)

    def test_check_ignores_latency_and_catches_a_changed_number(self):
        good = "8 GB, 1,250, Grafana, Raspberry Pi 5"
        self.write_out("out-a.json", "alpha", [result("P3", good, good)])
        table = os.path.join(self.dir, "results.tsv")
        code, _ = self.run_main("--write", table)
        self.assertEqual(code, 0)
        self.assertEqual(self.run_main("--check", table)[0], 0)
        # same outputs, different timings: still no difference
        self.write_out("out-a.json", "alpha", [result("P3", good, good, latency=(9.0, 9.0))])
        self.assertEqual(self.run_main("--check", table)[0], 0)
        # mutation: one number in the committed output changes
        mutated = good.replace("1,250", "1,25")
        self.write_out("out-a.json", "alpha", [result("P3", mutated, mutated)])
        code, text = self.run_main("--check", table)
        self.assertEqual(code, 1)
        self.assertIn("row 1:", text)
        self.assertIn("1,250", text)

    def test_check_reports_row_count_difference(self):
        self.write_out("out-a.json", "alpha", [result("P1", "t", "t")])
        table = os.path.join(self.dir, "results.tsv")
        self.run_main("--write", table)
        self.write_out("out-a.json", "alpha", [result("P1", "t", "t"), result("P1", "t", "t", target="de")])
        code, text = self.run_main("--check", table)
        self.assertEqual(code, 1)
        self.assertIn("row count: committed 1 computed 2", text)

    def test_summary_line_counts_per_engine(self):
        good = "8 GB, 1,250, Grafana, Raspberry Pi 5"
        self.write_out("out-a.json", "alpha", [result("P3", good, good), result("P3", "none", "none", target="de")])
        _, text = self.run_main()
        self.assertIn("alpha: identical on both calls 2 of 2; passages with changed numbers 1; passages with changed names 1", text)


if __name__ == "__main__":
    unittest.main()
