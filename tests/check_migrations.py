"""Keep the SQL, browser, and rush test schemas in sync with the migration directory."""

import difflib
import sys
from db_test_sources import ROOT, schema_sources

migration_dir = ROOT / "supabase" / "migrations"
expected = [path.relative_to(ROOT).as_posix() for path in sorted(migration_dir.glob("*.sql"))]
included = [source for source in schema_sources() if source.startswith("supabase/migrations/")]

if included != expected:
    print("Update the SQL includes under tests/db to match the migration directory order.", file=sys.stderr)
    for line in difflib.unified_diff(included, expected, fromfile="tests/db_test.sql", tofile="supabase/migrations", lineterm=""):
        print(line, file=sys.stderr)
    sys.exit(1)

print(f"Migration inventory matches all {len(expected)} SQL files.")
