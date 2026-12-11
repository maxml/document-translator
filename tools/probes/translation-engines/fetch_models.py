"""Download pinned model files listed in a manifest and verify their sha256."""
import argparse, hashlib, json, os, sys, urllib.request

CHUNK = 1024 * 1024

def sha256_of(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(CHUNK), b""):
            h.update(chunk)
    return h.hexdigest()

def fail(label, message):
    print(f"FAIL    {label} {message}", file=sys.stderr)
    return False

def fetch(entry, base_url, dest):
    """Fetch one entry; return True on success, False on failure."""
    label = f"{entry['pair']}/{entry['name']}"
    target = os.path.join(dest, entry["pair"], entry["name"])
    part = target + ".part"
    expected = entry["sha256"]
    os.makedirs(os.path.dirname(target), exist_ok=True)
    try:
        if os.path.exists(target) and sha256_of(target) == expected:
            print(f"ok      {label} (cached)")
            return True
        h = hashlib.sha256()
        total = 0
        with urllib.request.urlopen(base_url + entry["location"], timeout=300) as r, open(part, "wb") as out:
            for chunk in iter(lambda: r.read(CHUNK), b""):
                h.update(chunk)
                out.write(chunk)
                total += len(chunk)
        if h.hexdigest() != expected:
            os.remove(part)
            return fail(label, f"sha256 mismatch: expected {expected} got {h.hexdigest()}")
        os.replace(part, target)
        print(f"ok      {label} (downloaded {total} bytes)")
        return True
    except OSError as exc:
        if os.path.exists(part):
            os.remove(part)
        return fail(label, repr(exc))

def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--manifest", required=True)
    ap.add_argument("--dest", required=True)
    args = ap.parse_args(argv)
    with open(args.manifest, encoding="utf-8") as f:
        manifest = json.load(f)
    ok = True
    for entry in manifest["files"]:
        ok = fetch(entry, manifest["base_url"], args.dest) and ok
    return 0 if ok else 1

if __name__ == "__main__":
    raise SystemExit(main())
