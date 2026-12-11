import hashlib
import re
import shutil
import sys
import tempfile
import urllib.request
from pathlib import Path

from argostranslate import package, settings

SHA256_RE = re.compile(r"[0-9a-f]{64}\Z")
NAME_RE = re.compile(r"[A-Za-z0-9._-]+\Z")
USER_AGENT = "translate-engine-build/1.0"


def read_lock(path):
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeError) as error:
        raise ValueError(f"cannot read lock file: {error}") from error

    entries = []
    names = set()
    for line_number, raw_line in enumerate(lines, 1):
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        fields = line.split()
        if len(fields) != 3:
            raise ValueError(f"line {line_number}: expected three fields")
        digest, name, address = fields
        if not SHA256_RE.fullmatch(digest):
            raise ValueError(f"line {line_number}: invalid sha256")
        if not NAME_RE.fullmatch(name):
            raise ValueError(f"line {line_number}: invalid file name")
        if not name.endswith((".argosmodel", ".onnx")):
            raise ValueError(f"line {line_number}: unsupported file type")
        if name in names:
            raise ValueError(f"line {line_number}: duplicate file name {name}")
        if not address.startswith("https://"):
            raise ValueError(f"line {line_number}: address must start with https://")
        names.add(name)
        entries.append({"sha256": digest, "name": name, "url": address})
    if not entries:
        raise ValueError("lock file contains no model files")
    return entries


def download(entry, destination):
    last_error = None
    for _ in range(3):
        try:
            digest = hashlib.sha256()
            request = urllib.request.Request(entry["url"], headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(request, timeout=120) as response, destination.open("wb") as output:
                while True:
                    chunk = response.read(64 * 1024)
                    if not chunk:
                        break
                    output.write(chunk)
                    digest.update(chunk)
            return digest.hexdigest()
        except Exception as error:
            last_error = error
            try:
                destination.unlink()
            except OSError:
                pass
    raise RuntimeError(str(last_error))


def main():
    if len(sys.argv) != 2:
        print("usage: install-models.py <models.lock>", file=sys.stderr)
        return 2
    try:
        entries = read_lock(sys.argv[1])
    except ValueError as error:
        print(str(error), file=sys.stderr)
        return 2

    try:
        temporary = tempfile.mkdtemp(prefix="translate-models-")
    except OSError as error:
        print(f"cannot create temporary directory: {error}", file=sys.stderr)
        return 1

    verified = []
    try:
        for entry in entries:
            destination = Path(temporary) / entry["name"]
            try:
                actual = download(entry, destination)
            except Exception as error:
                print(f"download failed for {entry['name']} after 3 attempts: {error}", file=sys.stderr)
                return 1
            if actual != entry["sha256"]:
                print(
                    f"checksum mismatch for {entry['name']}: expected {entry['sha256']}, got {actual}",
                    file=sys.stderr,
                )
                return 1
            verified.append((entry, destination))

        mini_dir = Path(settings.data_dir) / "minisbd"
        try:
            for entry, source in verified:
                if entry["name"].endswith(".argosmodel"):
                    package.install_from_path(source)
                else:
                    mini_dir.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(source, mini_dir / entry["name"])
        except Exception as error:
            print(f"failed to install model files: {error}", file=sys.stderr)
            return 1
    finally:
        shutil.rmtree(temporary)

    print(f"installed {len(verified)} model files")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
