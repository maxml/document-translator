import json
import os
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import engines  # noqa: E402


class Handler(BaseHTTPRequestHandler):
    seen = []

    def log_message(self, *args):
        pass

    def do_GET(self):
        body = json.dumps([{"code": "uk"}, {"code": "de"}, {"code": "en"}]).encode()
        self.send_response(200)
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        payload = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Handler.seen.append((self.path, self.headers["Content-Type"], payload))
        if payload["q"] == "bad":
            self.send_response(400)
            self.end_headers()
            self.wfile.write(b'{"error": "nope"}')
            return
        reply = {"other": 1} if payload["q"] == "empty" else {"translatedText": payload["q"].upper()}
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(reply).encode())


class LibreTranslateEngineTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.url = f"http://127.0.0.1:{cls.server.server_port}/"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_translate_posts_json_and_returns_translated_text(self):
        engine = engines.make_engine("libretranslate", url=self.url)
        self.assertEqual(engine.translate("abc", "en", "uk", "html"), "ABC")
        path, ctype, payload = Handler.seen[-1]
        self.assertEqual(path, "/translate")
        self.assertEqual(ctype, "application/json")
        self.assertEqual(payload, {"q": "abc", "source": "en", "target": "uk", "format": "html"})

    def test_http_error_carries_status_and_body(self):
        engine = engines.make_engine("libretranslate", url=self.url)
        with self.assertRaises(Exception) as ctx:
            engine.translate("bad", "en", "uk", "text")
        self.assertIn("400", str(ctx.exception))
        self.assertIn("nope", str(ctx.exception))

    def test_response_without_translated_text_raises(self):
        engine = engines.make_engine("libretranslate", url=self.url)
        with self.assertRaises(Exception) as ctx:
            engine.translate("empty", "en", "uk", "text")
        self.assertIn("other", str(ctx.exception))

    def test_info_lists_languages_and_never_raises(self):
        self.assertEqual(engines.make_engine("libretranslate", url=self.url).info(), {"languages": ["de", "en", "uk"]})
        self.assertEqual(engines.make_engine("libretranslate", url="http://127.0.0.1:1/").info(), {})

    def test_supports_text_and_html(self):
        engine = engines.make_engine("libretranslate", url=self.url)
        self.assertTrue(engine.supports("text") and engine.supports("html"))


class FactoryTest(unittest.TestCase):
    def test_unknown_engine(self):
        with self.assertRaisesRegex(ValueError, "unknown engine: nope"):
            engines.make_engine("nope")

    def test_missing_options(self):
        with self.assertRaises(ValueError):
            engines.make_engine("libretranslate")
        with self.assertRaises(ValueError):
            engines.make_engine("bergamot")

    def test_opus_mt_is_text_only(self):
        engine = engines.make_engine("opus-mt")
        self.assertTrue(engine.supports("text"))
        self.assertFalse(engine.supports("html"))
        with self.assertRaises(ValueError):
            engine.translate("x", "en", "uk", "html")

    def test_bergamot_names_the_missing_model_folder(self):
        with tempfile.TemporaryDirectory() as tmp:
            engine = engines.make_engine("bergamot", models_dir=tmp)
            with self.assertRaises(FileNotFoundError) as ctx:
                engine._files("en-uk")
            self.assertIn("en-uk", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
