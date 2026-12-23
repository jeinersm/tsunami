#!/usr/bin/env python3
"""Does production's database still match the migrations in this commit?

Changes reach production only through the Deploy to production workflow, so any other difference was made by hand (or by
Supabase) and is missing from the code, the tests and a rebuilt database. drift.yml runs this every night.

It builds a throwaway local database from the migrations production has recorded, then compares every table, column,
index, trigger, policy, function, grant and scheduled job (scripts/schema_drift.sql) with production's, read in one
read-only transaction. A merged migration that is still waiting for approval is listed, but is not a difference.

Needs SUPABASE_DB_URL, and a local Postgres of production's major version through the usual PG* variables.
Run: SUPABASE_DB_URL=... python3 scripts/schema_drift.py report.md
Exits 0 for a match, 1 for a difference, 2 if it could not check. The report names what differs but never shows a
definition: the repo and its issues are public, and something added by hand could hold a key. No rows are read apart
from the list of migrations and the scheduled jobs.
"""

import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import NamedTuple

import check_live_backend as live

ROOT = Path(__file__).resolve().parents[1]
VERSION = "select json_build_object('postgres', current_setting('server_version_num')::int / 10000);"
PRODUCTION = """
select json_build_object('migration', version) from supabase_migrations.schema_migrations;
select json_build_object('name', 'scheduled job ' || jobname, 'definition', concat_ws(E'\\n', schedule, command, active))
from cron.job;
"""
# Supabase's own, in public: with an event trigger it turns on row security for each new table there. If a migration
# forgets to, the table itself is reported ("Differs"), and the fix is a migration that says so.
SUPABASE_OWN = ("function public.rls_auto_enable()",)


class Result(NamedTuple):
    differences: list
    waiting: list


def run_sql(db, sql, what):
    """The query's JSON lines. db is a local name or a connection URL; errors never include it."""
    env = {**os.environ, "PGCONNECT_TIMEOUT": "20", "PGOPTIONS": "-c client_min_messages=warning"}
    result = subprocess.run(["psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-d", db],
                            input=sql, env=env, capture_output=True, text=True, timeout=300)
    if result.returncode != 0:
        raise RuntimeError(f"Could not {what} (psql exit {result.returncode}).")
    return [json.loads(line) for line in result.stdout.splitlines() if line.strip()]


def build_database(root, name, versions):
    """A local database with only these migrations, in the order they run."""
    subprocess.run(["createdb", name], check=True, capture_output=True, text=True)
    files = [root / "tests" / "auth_stub.sql"]
    files += [path for path in sorted((root / "supabase" / "migrations").glob("*.sql"))
              if path.name.split("_", 1)[0] in versions]
    run_sql(name, "".join(f"\\i {path}\n" for path in files), "build the database from the migrations")


def snapshot_sql(extra=""):
    query = (ROOT / "scripts" / "schema_drift.sql").read_text()
    return f"begin isolation level repeatable read read only;\n{VERSION}\n{extra}\n{query}\ncommit;\n"


def expected_jobs(root, db):
    """The scheduled jobs scripts/restore_extras.sql sets up, leaving out any whose function isn't in db yet."""
    text = (root / "scripts" / "restore_extras.sql").read_text()
    match = re.search(r"\(values.*?\) as jobs\(name,cadence,worker,command\)", text, re.DOTALL)
    if not match:
        raise RuntimeError("Could not find the scheduled jobs in scripts/restore_extras.sql.")
    rows = run_sql(db, "select json_build_object('name', 'scheduled job ' || name, 'definition', "
                       f"concat_ws(E'\\n', cadence, command, true)) from {match.group(0)} "
                       "where to_regprocedure(worker) is not null;", "read the expected scheduled jobs")
    return by_name(rows)


def by_name(rows):
    return {row["name"]: row["definition"] for row in rows
            if "name" in row and not row["name"].endswith(SUPABASE_OWN)}


def same_postgres(production, local):
    """Postgres writes some definitions differently from one major version to the next."""
    versions = [next(row["postgres"] for row in rows if "postgres" in row) for rows in (production, local)]
    if versions[0] != versions[1]:
        raise RuntimeError(f"Production runs Postgres {versions[0]} and the comparison database {versions[1]}: "
                           "use the same major version (.github/workflows/drift.yml).")


def compare(expected, actual):
    differences = []
    for name in sorted(expected.keys() | actual.keys(), key=lambda name: name.split(" ", 1)[::-1]):
        if name not in actual:
            differences.append(f"Missing in production: {name}")
        elif name not in expected:
            differences.append(f"Only in production: {name}")
        elif expected[name] != actual[name]:
            differences.append(f"Differs: {name}")
    return differences


def check(root, production):
    rows = run_sql(production, snapshot_sql(PRODUCTION), "read production's database")
    applied = {row["migration"] for row in rows if "migration" in row}
    actual = by_name(rows)
    in_repo = live.repo_migrations(root)

    scratch = f"tsunami_drift_expected_{os.getpid()}"
    try:
        build_database(root, scratch, applied)
        built = run_sql(scratch, snapshot_sql(), "read the database built from the migrations")
        same_postgres(rows, built)
        expected = by_name(built)
        expected.update(expected_jobs(root, scratch))
    finally:
        subprocess.run(["dropdb", "--if-exists", scratch], capture_output=True)

    unknown = [f"Only in production: migration {version}" for version in sorted(applied - set(in_repo))]
    return Result(unknown + compare(expected, actual), [version for version in in_repo if version not in applied])


def report(result):
    lines = []
    if result.differences:
        lines += ["Production's database does not match the migrations on `main`:", ""]
        lines += [f"- {difference}" for difference in result.differences]
    else:
        lines.append("Production's database matches the migrations on `main`.")
    if result.waiting:
        lines += ["", "Merged but not in production yet, which is fine while a Deploy to production run waits for "
                      "approval: " + ", ".join(result.waiting)]
    return "\n".join(lines) + "\n"


def main(argv):
    if len(argv) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    db_url = os.environ.get("SUPABASE_DB_URL", "")
    try:
        if not db_url:
            raise ValueError("SUPABASE_DB_URL is not set.")
        live.production_ref(ROOT, db_url)
        result = check(ROOT, db_url)
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as error:
        # A subprocess error's own text would show its command, and with it the connection URL.
        reason = "a command failed" if isinstance(error, subprocess.SubprocessError) else error
        print(f"Could not check production's database: {reason}", file=sys.stderr)
        return 2
    text = report(result)
    Path(argv[0]).write_text(text)
    print(text)
    return 1 if result.differences else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
