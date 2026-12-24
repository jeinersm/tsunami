"""How much of the Edge Functions their tests run, and a floor it may not fall below.

    deno task test:functions --coverage=/tmp/cov
    deno coverage --lcov /tmp/cov | python3 tests/check_function_coverage.py

A function no test loads is missing from Deno's report, so every file is looked for by name: a new Edge Function
without a test fails here instead of leaving the percentage looking fine. Raise the floors when coverage rises.
"""

import sys
from pathlib import Path

# Set Dec 24, 2026, just under that day's 90.4% and 83.5%.
LINE_FLOOR = 90.0
BRANCH_FLOOR = 83.0
NO_CODE = {"_shared/db_types.ts"}  # types only, generated from the database

functions = Path(__file__).resolve().parents[1] / "supabase" / "functions"


def read_lcov(text):
    """{file: {"LF": lines, "LH": lines run, "BRF": branches, "BRH": branches run}} for the Edge Functions' files."""
    files, counts = {}, {}
    for line in text.splitlines():
        key, _, value = line.partition(":")
        if key == "SF":
            path = value.split("?")[0]
            _, found, name = path.partition("supabase/functions/")
            counts = files.setdefault(name, dict.fromkeys(("LF", "LH", "BRF", "BRH"), 0)) if found else {}
        elif key in counts:
            counts[key] = max(counts[key], int(value))
    return files


def percent(files, hit, found):
    total = sum(f[found] for f in files.values())
    return 100 * sum(f[hit] for f in files.values()) / total if total else 0.0


def problems(files, expected, line_floor=LINE_FLOOR, branch_floor=BRANCH_FLOOR):
    out = [f"No test runs supabase/functions/{name}." for name in sorted(expected - files.keys())]
    for what, value, floor in (
        ("lines", percent(files, "LH", "LF"), line_floor),
        ("branches", percent(files, "BRH", "BRF"), branch_floor),
    ):
        if value < floor:
            out.append(f"The tests run {value:.1f}% of the Edge Functions' {what}; the floor is {floor}%.")
    return out


if __name__ == "__main__":
    covered = read_lcov(sys.stdin.read())
    every = {p.relative_to(functions).as_posix() for p in functions.rglob("*.ts")} - NO_CODE
    for name, f in sorted(covered.items(), key=lambda item: item[1]["LH"] / (item[1]["LF"] or 1)):
        print(f"{100 * f['LH'] / (f['LF'] or 1):6.1f}%  {name}")
    print(f"Lines {percent(covered, 'LH', 'LF'):.1f}%, branches {percent(covered, 'BRH', 'BRF'):.1f}%.")
    found = problems(covered, every)
    if found:
        print("\n".join(found), file=sys.stderr)
        sys.exit(1)
