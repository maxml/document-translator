import argparse
import json
from pathlib import Path

HEADER = "engine\tpassage\ttarget\tformat\tidentical\tnumbers_changed\tnames_changed\tlatency_s"


def load_json(path):
    with open(path, encoding="utf-8") as source:
        return json.load(source)


def cell(value):
    return str(value).replace("\t", " ").replace("\r", " ").replace("\n", " ")


def missing_items(items, output):
    if output is None:
        return "error"
    missing = [cell(item) for item in items if str(item) not in output]
    return ";".join(missing) if missing else "-"


def build_rows(passages_path, samples_dir):
    passages = {item["id"]: item for item in load_json(passages_path)["passages"]}
    rows = []
    for path in sorted(Path(samples_dir).glob("out-*.json"), key=lambda item: item.name):
        data = load_json(path)
        for result in data["results"]:
            passage_id = result["passage"]
            if passage_id not in passages:
                raise SystemExit(f"Unknown passage id: {passage_id}")
            passage = passages[passage_id]
            first, second = result["output"], result["output_second_call"]
            identical = ("yes" if first == second else "no") if isinstance(first, str) and isinstance(second, str) else "error"
            rows.append([
                cell(data["engine"]), cell(passage_id), cell(result["target"]), cell(result["format"]),
                identical, missing_items(passage["numbers"], first),
                missing_items(passage["names"], first),
                f"{sum(result['latency_s']) / len(result['latency_s']):.2f}",
            ])
    return rows


def format_table(rows):
    return "\n".join([HEADER] + ["\t".join(row) for row in rows]) + "\n"


def summary_text(passages_path, samples_dir):
    rows = build_rows(passages_path, samples_dir)
    header = "\t".join([
        "engine",
        "results",
        "identical_on_both_calls",
        "numbers_changed",
        "names_changed",
        "first_call_min_s",
        "first_call_max_s",
        "first_call_median_s",
        "second_call_min_s",
        "second_call_max_s",
        "load_s",
    ])
    lines = [header]
    for path in sorted(Path(samples_dir).glob("out-*.json"), key=lambda p: p.name):
        data = load_json(path)
        engine = data["engine"]
        results = data.get("results", [])
        group = [row for row in rows if row[0] == engine]
        identical = sum(row[4] == "yes" for row in group)
        numbers = sum(row[5] not in ("-", "error") for row in group)
        names = sum(row[6] not in ("-", "error") for row in group)
        first = []
        second = []
        for entry in results:
            latency = entry.get("latency_s")
            if not latency:
                continue
            if len(latency) > 0 and latency[0] is not None:
                first.append(latency[0])
            if len(latency) > 1 and latency[1] is not None:
                second.append(latency[1])
        first = sorted(first)
        second = sorted(second)
        first_stats = []
        if first:
            count = len(first)
            if count % 2:
                median = first[count // 2]
            else:
                median = (first[count // 2 - 1] + first[count // 2]) / 2
            first_stats = [first[0], first[-1], median]
        second_stats = []
        if second:
            second_stats = [second[0], second[-1]]
        first_text = [format(round(v, 3), ".3f").rstrip("0").rstrip(".") for v in first_stats] or ["-", "-", "-"]
        second_text = [format(round(v, 3), ".3f").rstrip("0").rstrip(".") for v in second_stats] or ["-", "-"]
        load = data.get("load_s")
        if load:
            load_text = " ".join(
                target + ":" + format(round(seconds, 3), ".3f").rstrip("0").rstrip(".")
                for target, seconds in load.items()
            )
        else:
            load_text = "-"
        lines.append("\t".join(
            [engine, str(len(results)), str(identical), str(numbers), str(names)]
            + first_text
            + second_text
            + [load_text]
        ))
    return "\n".join(lines) + "\n"


def compare(committed_text, rows):
    lines = committed_text.splitlines()
    committed = lines[1:] if lines else []
    differences = []
    for index in range(max(len(committed), len(rows))):
        expected = committed[index].split("\t")[:-1] if index < len(committed) else None
        actual = rows[index][:-1] if index < len(rows) else None
        if expected is None or actual is None:
            continue
        expected_text = "\t".join(expected)
        actual_text = "\t".join(actual)
        if expected_text != actual_text:
            differences.append(f"row {index + 1}: expected {expected_text} got {actual_text}")
    if len(committed) != len(rows):
        differences.append(f"row count: committed {len(committed)} computed {len(rows)}")
    return differences


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--passages", required=True)
    parser.add_argument("--samples", required=True)
    parser.add_argument("--write")
    parser.add_argument("--check")
    parser.add_argument("--summary")
    args = parser.parse_args(argv)
    rows = build_rows(args.passages, args.samples)
    table = format_table(rows)
    if args.check:
        differences = compare(Path(args.check).read_text(encoding="utf-8"), rows)
        if differences:
            print("\n".join(differences))
            print(table, end="")
            return 1
        if args.summary:
            with open(args.summary, "w", encoding="utf-8", newline="\n") as target:
                target.write(summary_text(args.passages, args.samples))
        if args.write:
            with open(args.write, "w", encoding="utf-8", newline="\n") as target:
                target.write(table)
        print("no difference in the non-timing columns")
        return 0
    if args.summary:
        with open(args.summary, "w", encoding="utf-8", newline="\n") as target:
            target.write(summary_text(args.passages, args.samples))
    if args.write:
        with open(args.write, "w", encoding="utf-8", newline="\n") as target:
            target.write(table)
    print(table, end="")
    print()
    engines = sorted({row[0] for row in rows})
    for engine in engines:
        group = [row for row in rows if row[0] == engine]
        identical = sum(row[4] == "yes" for row in group)
        numbers = sum(row[5] not in ("-", "error") for row in group)
        names = sum(row[6] not in ("-", "error") for row in group)
        print(f"{engine}: identical on both calls {identical} of {len(group)}; passages with changed numbers {numbers}; passages with changed names {names}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
