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
    args = parser.parse_args(argv)
    rows = build_rows(args.passages, args.samples)
    table = format_table(rows)
    if args.check:
        differences = compare(Path(args.check).read_text(encoding="utf-8"), rows)
        if differences:
            print("\n".join(differences))
            print(table, end="")
            return 1
        if args.write:
            with open(args.write, "w", encoding="utf-8", newline="\n") as target:
                target.write(table)
        print("no difference in the non-timing columns")
        return 0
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
