import json
import sys


def load(path):
    with open(path, encoding="utf-8") as file:
        return json.load(file)


def compare(committed, new):
    engine = committed.get("engine", "<unknown>")
    differences = []
    if committed.get("engine") != new.get("engine"):
        differences.append(
            f"{engine} engine: committed {committed.get('engine')!r} "
            f"new {new.get('engine')!r}"
        )
    old_info = committed.get("engine_info", {})
    new_info = new.get("engine_info", {})
    for field in sorted(set(old_info) | set(new_info)):
        old = old_info.get(field, "<missing>")
        current = new_info.get(field, "<missing>")
        if old != current:
            differences.append(
                f"{engine} engine_info.{field}: committed {old!r} new {current!r}"
            )

    def result_map(data):
        return {
            (item["passage"], item["target"], item["format"]): item
            for item in data.get("results", [])
        }

    old_results = result_map(committed)
    new_results = result_map(new)
    for key in sorted(set(old_results) | set(new_results), key=lambda k: tuple(map(str, k))):
        label = " ".join(map(str, key))
        if key not in old_results:
            differences.append(f"{engine} {label}: missing from committed")
            continue
        if key not in new_results:
            differences.append(f"{engine} {label}: missing from new")
            continue
        old, current = old_results[key], new_results[key]
        for field in ("output", "output_second_call"):
            left, right = old.get(field), current.get(field)
            if left != right:
                if isinstance(left, str) and isinstance(right, str):
                    position = next(
                        (i for i, pair in enumerate(zip(left, right)) if pair[0] != pair[1]),
                        min(len(left), len(right)),
                    )
                    detail = f"differs at position {position}"
                else:
                    detail = f"committed {left!r} new {right!r}"
                differences.append(f"{engine} {label} {field}: {detail}")
        if old.get("error") != current.get("error"):
            differences.append(
                f"{engine} {label} error: committed {old.get('error')!r} "
                f"new {current.get('error')!r}"
            )
    return differences


def main(argv=None):
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("committed")
    parser.add_argument("new")
    args = parser.parse_args(argv)
    differences = compare(load(args.committed), load(args.new))
    if differences:
        print("\n".join(differences))
        return 1
    print("no difference in output text and engine_info")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
