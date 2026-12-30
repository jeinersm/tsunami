"""Read the schema inputs in the same order as the psql test driver."""

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DRIVER = ROOT / "tests" / "db_test.sql"
INCLUDE = re.compile(r"^\\(i|ir)[ \t]+(\S+)[ \t]*$", re.MULTILINE)


def schema_sources(path=DRIVER):
    for mode, name in INCLUDE.findall(path.read_text()):
        if mode == "ir":
            yield from schema_sources(path.parent / name)
        elif name == "tests/auth_stub.sql" or name.startswith("supabase/migrations/"):
            yield name


if __name__ == "__main__":
    for source in schema_sources():
        print(f"\\i {source}")
