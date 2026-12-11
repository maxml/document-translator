"""Local machine-translation engines used by the translation probe."""
import json
import os
import platform
import urllib.error
import urllib.request


class Engine:
    """Base class of all translation engines."""
    name = "base"
    def supports(self, fmt: str) -> bool:
        return fmt == "text"
    def info(self) -> dict:
        return {}
    def translate(self, text: str, source: str, target: str, fmt: str) -> str:
        raise NotImplementedError

    def load(self, source: str, target: str) -> None:
        """Prepare the engine for a language pair before timing starts."""
        return None


class LibreTranslateEngine(Engine):
    """Engine that calls a LibreTranslate HTTP server."""
    name = "libretranslate"
    def __init__(self, url: str):
        self.url = url.rstrip("/")
    def supports(self, fmt: str) -> bool:
        return fmt in ("text", "html")
    def info(self) -> dict:
        try:
            with urllib.request.urlopen(self.url + "/languages", timeout=30) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            return {"languages": sorted(item["code"] for item in data)}
        except Exception:
            return {}
    def translate(self, text: str, source: str, target: str, fmt: str) -> str:
        body = {"q": text, "source": source, "target": target, "format": fmt}
        req = urllib.request.Request(
            self.url + "/translate", data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=300) as resp:
                raw = resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:200]
            raise RuntimeError(f"HTTP {exc.code}: {detail}") from exc
        data = json.loads(raw) if raw.lstrip().startswith("{") else {}
        result = data.get("translatedText")
        if not isinstance(result, str):
            raise RuntimeError(f"no translatedText in response: {raw[:200]}")
        return result


_CONFIG = (
    "models: [{model}]\nvocabs: [{vocab}, {vocab}]\nshortlist: [{lex}, false]\n"
    "beam-size: 1\nnormalize: 1.0\nword-penalty: 0\nmax-length-break: 128\n"
    "mini-batch-words: 1024\nworkspace: 128\nmax-length-factor: 2.0\n"
    "skip-cost: true\ncpu-threads: 0\nquiet: true\nquiet-translation: true\n"
    "gemm-precision: int8shiftAlphaAll\nalignment: soft\n"
)


class BergamotEngine(Engine):
    """Engine that uses the bergamot Python bindings with local models."""
    name = "bergamot"
    def __init__(self, models_dir: str):
        self.models_dir = models_dir
        self._service, self._models = None, {}
    def supports(self, fmt: str) -> bool:
        return fmt in ("text", "html")
    def _files(self, pair: str) -> list:
        folder = os.path.abspath(os.path.join(self.models_dir, pair))
        if not os.path.isdir(folder):
            raise FileNotFoundError(f"model folder not found: {folder}")
        paths = []
        for prefix, suffix in (("model.", ".bin"), ("vocab.", ".spm"), ("lex.", ".bin")):
            found = sorted(n for n in os.listdir(folder) if n.startswith(prefix) and n.endswith(suffix))
            if not found:
                raise FileNotFoundError(f"missing {prefix}*{suffix} file in {folder}")
            paths.append(os.path.join(folder, found[0]))
        return paths

    def load(self, source: str, target: str) -> None:
        """Load the model for a language pair; safe to call more than once."""
        import bergamot
        pair = f"{source}-{target}"
        if pair not in self._models:
            model, vocab, lex = self._files(pair)
            if self._service is None:
                self._service = bergamot.Service(bergamot.ServiceConfig(numWorkers=2))
            config = _CONFIG.format(model=model, vocab=vocab, lex=lex)
            self._models[pair] = self._service.modelFromConfig(config)
    def translate(self, text: str, source: str, target: str, fmt: str) -> str:
        import bergamot
        self.load(source, target)
        pair = f"{source}-{target}"
        options = bergamot.ResponseOptions(alignment=False, qualityScores=False, HTML=(fmt == "html"))
        responses = self._service.translate(self._models[pair], bergamot.VectorString([text]), options)
        return responses[0].target.text
    def info(self) -> dict:
        from importlib.metadata import version
        return {"bergamot": version("bergamot"), "python": platform.python_version(), "beam_size": 1}


class OpusMtEngine(Engine):
    """Engine that runs Helsinki-NLP OPUS-MT Marian models via transformers."""
    name = "opus-mt"
    def __init__(self):
        self._loaded = {}

    def load(self, source: str, target: str) -> None:
        """Load the tokenizer and model for a language pair; safe to call more than once."""
        import torch, transformers
        name = f"Helsinki-NLP/opus-mt-{source}-{target}"
        if name not in self._loaded:
            if not self._loaded:
                torch.set_num_threads(4)
            self._loaded[name] = (transformers.MarianTokenizer.from_pretrained(name),
                                  transformers.MarianMTModel.from_pretrained(name))
    def translate(self, text: str, source: str, target: str, fmt: str) -> str:
        if fmt != "text":
            raise ValueError("opus-mt supports only the text format")
        self.load(source, target)
        name = f"Helsinki-NLP/opus-mt-{source}-{target}"
        tokenizer, model = self._loaded[name]
        batch = tokenizer([text], return_tensors="pt", padding=True, truncation=True, max_length=512)
        ids = model.generate(**batch, num_beams=4, max_new_tokens=512)
        return tokenizer.batch_decode(ids, skip_special_tokens=True)[0]
    def info(self) -> dict:
        import torch, transformers
        return {"torch": torch.__version__, "transformers": transformers.__version__,
                "python": platform.python_version(), "num_beams": 4}


def make_engine(name: str, url: str | None = None, models_dir: str | None = None) -> Engine:
    if name == "opus-mt":
        return OpusMtEngine()
    if name == "libretranslate" and url:
        return LibreTranslateEngine(url)
    if name == "bergamot" and models_dir:
        return BergamotEngine(models_dir)
    if name in ("libretranslate", "bergamot"):
        raise ValueError(f"engine {name} is missing its url or models_dir")
    raise ValueError(f"unknown engine: {name}")
