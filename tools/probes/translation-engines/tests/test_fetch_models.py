import contextlib
import hashlib
import io
import json
import os
import pathlib
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import fetch_models  # noqa: E402


class FetchModelsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = pathlib.Path(self.tmp.name)
        self.remote = root / "remote"
        self.remote.mkdir()
        self.dest = root / "dest"
        self.data = b"model-bytes" * 1000
        (self.remote / "abc.bin").write_bytes(self.data)
        self.manifest = root / "manifest.json"

    def write_manifest(self, sha):
        entry = {"pair": "en-uk", "version": "1", "name": "model.bin", "location": "abc.bin", "sha256": sha, "size": len(self.data)}
        self.manifest.write_text(json.dumps({"schema": 1, "base_url": self.remote.as_uri() + "/", "files": [entry]}))

    def run_main(self):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = fetch_models.main(["--manifest", str(self.manifest), "--dest", str(self.dest)])
        return code, out.getvalue(), err.getvalue()

    def test_downloads_verifies_and_then_uses_the_cache(self):
        self.write_manifest(hashlib.sha256(self.data).hexdigest())
        code, out, _ = self.run_main()
        self.assertEqual(code, 0)
        self.assertEqual((self.dest / "en-uk" / "model.bin").read_bytes(), self.data)
        self.assertIn("downloaded", out)
        (self.remote / "abc.bin").unlink()  # a second run must not need the network
        code, out, _ = self.run_main()
        self.assertEqual(code, 0)
        self.assertIn("(cached)", out)

    def test_hash_mismatch_fails_and_leaves_no_file(self):
        self.write_manifest("0" * 64)
        code, _, err = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn("sha256 mismatch", err)
        self.assertFalse((self.dest / "en-uk" / "model.bin").exists())
        self.assertFalse((self.dest / "en-uk" / "model.bin.part").exists())

    def test_corrupt_cached_file_is_replaced(self):
        self.write_manifest(hashlib.sha256(self.data).hexdigest())
        (self.dest / "en-uk").mkdir(parents=True)
        (self.dest / "en-uk" / "model.bin").write_bytes(b"stale")
        code, out, _ = self.run_main()
        self.assertEqual(code, 0)
        self.assertEqual((self.dest / "en-uk" / "model.bin").read_bytes(), self.data)

    def test_unreachable_file_is_reported_and_run_continues(self):
        self.write_manifest(hashlib.sha256(self.data).hexdigest())
        (self.remote / "abc.bin").unlink()
        code, _, err = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn("FAIL", err)


if __name__ == "__main__":
    unittest.main()
