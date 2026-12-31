"""SQL written from now on keeps lines to 120 characters, the same limit `deno fmt` keeps for the code.

Migrations already applied to production are history and are never edited, so only migrations newer than
LAST_EXEMPT are checked. A long message can be split into adjacent string literals on separate lines, which
Postgres joins: 'first part '
            'second part'.
"""

import sys
from pathlib import Path

LIMIT = 120
LAST_EXEMPT = "20261222100000"  # the last migration written before this rule (least_privilege_grants)

root = Path(__file__).resolve().parents[1]


def checked_files():
    for path in sorted((root / "supabase" / "migrations").glob("*.sql")):
        if path.name.split("_", 1)[0] > LAST_EXEMPT:
            yield path
    yield root / "tests" / "db_test.sql"
    yield root / "tests" / "name_change_test.sql"
    yield from sorted((root / "tests" / "db").glob("*.sql"))


def long_lines(path):
    for number, line in enumerate(path.read_text().splitlines(), 1):
        if len(line) > LIMIT:
            yield f"{path.relative_to(root).as_posix()}:{number}: {len(line)} characters"


if __name__ == "__main__":
    files = list(checked_files())
    problems = [p for path in files for p in long_lines(path)]
    if problems:
        print(f"Keep SQL lines to {LIMIT} characters (split long text into adjacent string literals):", file=sys.stderr)
        print("\n".join("  " + p for p in problems), file=sys.stderr)
        sys.exit(1)
    print(f"Every checked SQL file keeps lines to {LIMIT} characters ({len(files)} files).")
