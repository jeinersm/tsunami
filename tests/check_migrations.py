"""Keep the SQL, browser, and rush test schemas in sync with the migration directory."""

import difflib
import re
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
migration_dir = root / "supabase" / "migrations"
expected = [path.relative_to(root).as_posix() for path in sorted(migration_dir.glob("*.sql"))]
test_sql = (root / "tests" / "db_test.sql").read_text()
included = re.findall(r"^\\i\s+(supabase/migrations/\S+\.sql)\s*$", test_sql, flags=re.MULTILINE)

if included != expected:
    print("Update the migration includes in tests/db_test.sql to match the directory order.", file=sys.stderr)
    for line in difflib.unified_diff(included, expected, fromfile="tests/db_test.sql", tofile="supabase/migrations", lineterm=""):
        print(line, file=sys.stderr)
    sys.exit(1)

print(f"Migration inventory matches all {len(expected)} SQL files.")
