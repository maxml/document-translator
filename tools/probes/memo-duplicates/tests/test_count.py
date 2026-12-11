import contextlib
import io
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import count  # noqa: E402

FENCE = chr(96) * 3

MD = "\n".join([
    "---",
    "title: Same",
    "---",
    "# Setup",
    "",
    "Install the tool first.",
    "Then run it.",
    "",
    FENCE,
    "Install the tool first.",
    FENCE,
    "",
    "- Same item that is long enough",
    "  continues here",
    "- short",
    "",
    "| Option | Default |",
    "|---|:--|",
    "| short | short |",
    "",
    "Same item that is long enough",
    "continues here",
    "",
    "# Setup",
])


class SplitBlocksTest(unittest.TestCase):
    def test_markdown_blocks(self):
        blocks = count.split_blocks(MD, "md")
        self.assertEqual(blocks, [
            "Setup",
            "Install the tool first.\nThen run it.",
            "Same item that is long enough\ncontinues here",
            "short",
            "Option", "Default", "short", "short",
            "Same item that is long enough\ncontinues here",
            "Setup",
        ])

    def test_transcript_lines_lose_their_timestamp(self):
        text = "[00:00:01] hello there\n\n[00:00:09]hello there\nno stamp\n"
        self.assertEqual(count.split_blocks(text, "txt"), ["hello there", "hello there", "no stamp"])

    def test_normalize_keeps_inner_whitespace_and_case(self):
        self.assertEqual(count.normalize("  a  b\r\nC \r"), "a  b\nC")
        self.assertEqual(count.normalize("é"), "é")


class CountTest(unittest.TestCase):
    def test_counts(self):
        long_a, long_b = "x" * 25, "y" * 24
        got = count.count([long_a, long_a, long_b, long_b, "z", "z", "z"])
        self.assertEqual(got["blocks"], 7)
        self.assertEqual(got["distinct"], 4)
        self.assertEqual(got["duplicate_blocks"], 3)
        self.assertEqual(got["duplicate_blocks_min25"], 1)
        self.assertEqual(got["chars"], 25 * 2 + 24 * 2 + 3)
        self.assertEqual(got["distinct_chars"], 25 + 24 + 1)


class MainTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)

    def write(self, name, text):
        path = os.path.join(self.tmp.name, name)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
        return path

    def run_main(self, *paths):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = count.main(list(paths))
        return code, out.getvalue().splitlines(), err.getvalue()

    def test_table_rows_and_total(self):
        a = self.write("a.md", "Same paragraph here that repeats\n\nSame paragraph here that repeats\n\nUnique one")
        b = self.write("b.txt", "[00:00:01] yes\n[00:00:02] yes\n[00:00:03] no\n")
        code, lines, _ = self.run_main(a, b)
        self.assertEqual(code, 0)
        self.assertEqual(lines[0], "file\tkind\tblocks\tdistinct_blocks\tduplicate_blocks\tduplicate_blocks_min25\tduplicate_chars_pct")
        rows = [line.split("\t") for line in lines[1:]]
        self.assertEqual(rows[0], ["a.md", "md", "3", "2", "1", "1", "43.2"])
        self.assertEqual(rows[1], ["b.txt", "txt", "3", "2", "1", "0", "37.5"])
        self.assertEqual(rows[2][:6], ["TOTAL", "-", "6", "4", "2", "1"])
        self.assertEqual(rows[2][6], "42.7")

    def test_duplicates_are_not_counted_across_files(self):
        a = self.write("a.txt", "same line\n")
        b = self.write("b.txt", "same line\n")
        _, lines, _ = self.run_main(a, b)
        self.assertEqual([line.split("\t")[4] for line in lines[1:]], ["0", "0", "0"])

    def test_folder_is_expanded_sorted_and_not_recursive(self):
        self.write("b.md", "one\n")
        self.write("a.txt", "two\n")
        self.write("skip.json", "{}")
        os.makedirs(os.path.join(self.tmp.name, "sub"))
        self.write(os.path.join("sub", "deep.md"), "three\n")
        _, lines, _ = self.run_main(self.tmp.name)
        self.assertEqual([line.split("\t")[0] for line in lines[1:]], ["a.txt", "b.md", "TOTAL"])

    def test_no_input_files(self):
        code, lines, err = self.run_main(self.tmp.name)
        self.assertEqual(code, 2)
        self.assertIn("no input files", err)

    def test_empty_document_has_zero_percent(self):
        a = self.write("a.md", "")
        _, lines, _ = self.run_main(a)
        self.assertEqual(lines[1].split("\t")[-1], "0.0")


if __name__ == "__main__":
    unittest.main()
