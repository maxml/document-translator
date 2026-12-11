import argparse
import json
import os
import time

from engines import make_engine


def parse_args(argv=None):
    p = argparse.ArgumentParser(description="Probe a translation engine with a set of passages.")
    p.add_argument("engine")
    p.add_argument("--passages", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--url")
    p.add_argument("--models")
    p.add_argument("--info", action="append", default=[], metavar="KEY=VALUE")
    args = p.parse_args(argv)
    pairs = {}
    for item in args.info:
        key, sep, value = item.partition("=")
        if not sep:
            p.error("--info expects KEY=VALUE, got %r" % item)
        pairs[key] = value
    args.info = pairs
    return args


def timed_call(engine, text, source, target, fmt):
    start = time.perf_counter()
    try:
        output, error = engine.translate(text, source, target, fmt), None
    except Exception as exc:
        output, error = None, repr(exc)
    return output, error, round(time.perf_counter() - start, 3)


def run_passage(engine, passage, source, target):
    fmt = passage["format"]
    load_error = None
    if hasattr(engine, "load"):
        try:
            engine.load(source, target)
        except Exception as exc:
            load_error = repr(exc)
    first = timed_call(engine, passage["text"], source, target, fmt)
    second = timed_call(engine, passage["text"], source, target, fmt)
    return {
        "passage": passage["id"],
        "target": target,
        "format": fmt,
        "latency_s": [first[2], second[2]],
        "output": first[0],
        "output_second_call": second[0],
        "error": load_error or first[1] or second[1],
    }


def main(argv=None):
    args = parse_args(argv)
    with open(args.passages, encoding="utf-8") as f:
        data = json.load(f)
    engine = make_engine(args.engine, url=args.url, models_dir=args.models)
    load_s = None
    if hasattr(engine, "load"):
        load_s = {}
        for target in data["targets"]:
            start = time.perf_counter()
            try:
                engine.load(data["source"], target)
            except Exception:
                pass
            load_s[target] = round(time.perf_counter() - start, 3)
    results = []
    for passage in data["passages"]:
        if not engine.supports(passage["format"]):
            continue
        for target in data["targets"]:
            results.append(run_passage(engine, passage, data["source"], target))
    info = dict(engine.info())
    info.update(args.info)
    doc = {"schema": 1, "engine": engine.name, "engine_info": dict(sorted(info.items()))}
    if load_s is not None:
        doc["load_s"] = load_s
    doc["results"] = results
    parent = os.path.dirname(args.out)
    if parent:
        os.makedirs(parent, exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=2, ensure_ascii=False)
        f.write("\n")
    for r in results:
        a, b = r["latency_s"]
        same = r["output"] is not None and r["output"] == r["output_second_call"]
        print("%s\t%s\t%s\t%s/%s\tidentical=%s\terror=%s" % (engine.name, r["passage"], r["target"], a, b, same, r["error"] or "-"))
    if load_s is not None:
        for target, seconds in load_s.items():
            print("load_s\t%s\t%s" % (target, seconds))
    return 0 if any(r["error"] is None for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
