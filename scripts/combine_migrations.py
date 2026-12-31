#!/usr/bin/env python3
"""Combine every migration into one file that builds the same database, and prove that it does.

  python3 scripts/combine_migrations.py combined.sql   write the file and compare; the repo is not touched
  python3 scripts/combine_migrations.py --replace      then put it in supabase/migrations in place of the old files,
                                                       point the tests at it and write scripts/combined_history.sql

The combined file takes the name and version of the newest migration it replaces, so a database that has them all
already has it too: it can never run there. Only the older versions need to leave such a database's list of
migrations, with scripts/combined_history.sql. A new Supabase project runs the combined file first.

Built from supabase/schema.sql (which CI keeps equal to the migrations), plus what that snapshot leaves out: the rows
the migrations add, the triggers on auth.users and the scheduled jobs (scripts/restore_extras.sql).

Needs a local Postgres 17 through the usual PG* variables, and pg_dump. No other database is ever read or changed.
Exits 1 if the two databases differ, naming what does.
"""

import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import schema_drift as drift

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / "supabase" / "migrations"

HEADER = """\
-- Every migration up to {version}, combined into one file by scripts/combine_migrations.py.
-- It builds the database as it stood after the last of them. Never edit it: add a new migration instead.
-- The {count} files it replaces, with their comments, are in git history (docs/history.md says what each did).

"""

# What a new Supabase project gives anon, authenticated and service_role on every new object in public. The snapshot
# lists each object's own access counting from none, so these come off first. The end of the file sets the lasting ones.
CLEAN_START = """\
create extension if not exists pgcrypto;
do $$
begin
  if exists (select from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net;
  end if;
end $$;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
"""

# Run once on each database that already has the old migrations (docs/deployment.md, "Combining the migrations").
HISTORY = """\
-- Shortens this database's list of applied migrations to match the combined file. It touches only that list: no table,
-- function or row of the app changes. Written by scripts/combine_migrations.py.
-- It stops without changing anything unless the list is exactly the {count} migrations that were combined.
-- The full list is kept in supabase_migrations.before_combining_{last}, and the last lines here say how to put it back.
begin;
set local lock_timeout = '10s';
lock table supabase_migrations.schema_migrations in access exclusive mode;
do $$
declare
  combined text[] := array[
{versions}];
  applied text[] := (select array_agg(version::text order by version) from supabase_migrations.schema_migrations);
begin
  if applied is distinct from combined then
    raise exception 'Nothing was changed: this database has % migrations, not the {count} that were combined. '
      'Only here: %. Missing here: %.', coalesce(cardinality(applied), 0),
      (select coalesce(string_agg(v, ', '), 'none') from unnest(applied) v where v <> all (combined)),
      (select coalesce(string_agg(v, ', '), 'none') from unnest(combined) v where v <> all (coalesce(applied, '{{}}')));
  end if;
end $$;
create table supabase_migrations.before_combining_{last} as select * from supabase_migrations.schema_migrations;
delete from supabase_migrations.schema_migrations where version <> '{last}';
update supabase_migrations.schema_migrations set name = 'combined', statements = null where version = '{last}';
commit;
select version, name from supabase_migrations.schema_migrations;   -- one row: {last}, combined

-- To undo it, before anything newer is deployed:
--   begin;
--   delete from supabase_migrations.schema_migrations;
--   insert into supabase_migrations.schema_migrations select * from supabase_migrations.before_combining_{last};
--   drop table supabase_migrations.before_combining_{last};
--   commit;
"""

# Tables the migrations put rows in, with each row as an insert. A column that fills itself in (a new id, the time
# now) is left to do so.
ROWS = r"""
set search_path = '';
create function pg_temp.inserts(t regclass) returns setof text language plpgsql as $$
declare cols text; vals text;
begin
  select string_agg(quote_ident(a.attname), ', ' order by a.attnum),
         -- When the settings were last changed: when this runs, as in the migrations.
         string_agg(case when t = 'public.settings'::regclass and a.attname = 'updated_at' then '''now()'''
                         else format('quote_nullable(%I)', a.attname) end, ', ' order by a.attnum)
    into cols, vals
  from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = t and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
    and coalesce(pg_get_expr(d.adbin, d.adrelid), '') not in ('gen_random_uuid()', 'now()', 'clock_timestamp()');
  return query execute format(
    'select format(%L, concat_ws('', '', %s)) from %s order by ctid',
    format('insert into %s (%s) values (%%s);', t, cols),
    vals, t);
end $$;
select json_build_object('table', c.oid::regclass, 'insert', i.line)
from pg_class c join pg_namespace n on n.oid = c.relnamespace, lateral pg_temp.inserts(c.oid::regclass) as i(line)
where c.relkind = 'r' and n.nspname not in ('auth', 'cron', 'vault', 'supabase_migrations', 'information_schema') and n.nspname !~ '^pg_'
order by c.oid;
"""

AUTH_TRIGGERS = """
set search_path = '';
select json_build_object('trigger', pg_get_triggerdef(oid)) from pg_trigger
where tgrelid = 'auth.users'::regclass and not tgisinternal order by tgname;
"""

USED_SEQUENCES = """
select json_build_object('sequence', schemaname || '.' || sequencename) from pg_sequences
where last_value is not null and schemaname <> 'auth';
"""


# Postgres prints these two in a form that it stores differently when read back. They mean the same, but the nightly
# drift check compares what is printed, so the combined file spells them as the migrations did.
AS_WRITTEN = {
    "(((self_pause_min_days >= 1) AND (self_pause_min_days <= self_pause_max_days)) AND":
        "(self_pause_min_days between 1 and self_pause_max_days AND",
    "            'confirmed'::text,\n": "            'confirmed',\n",
}


def sections(text):
    """The snapshot, cut where pg_dump starts each object: (header line, whole text)."""
    parts = re.split(r"(?m)^(?=--\n-- Name: )", text)
    return parts[0], [(re.search(r"-- Name: .*", part).group(0), part) for part in parts[1:]]


def combined(root, old, versions):
    # Every setting the snapshot changes goes back at the end, for whatever runs next in the same session.
    before, objects = sections((root / "supabase" / "schema.sql").read_text())
    names = re.findall(r"^SET (\w+) =", before, re.MULTILINE) + ["search_path"]
    extension = {row["name"] for row in drift.run_sql(old, """
      select json_build_object('name', format('%s(%s)', p.proname, pg_get_function_identity_arguments(p.oid)))
      from pg_proc p join pg_depend d on d.objid = p.oid and d.classid = 'pg_proc'::regclass and d.deptype = 'e'
      where p.pronamespace = 'public'::regnamespace;""", "list the extensions' functions")}

    def ours(header):
        # pgcrypto is in another schema on Supabase, so its lines would fail there.
        if "Type: EXTENSION" in header or header.startswith("-- Name: EXTENSION"):
            return False
        function = re.match(r"-- Name: FUNCTION (.*); Type: ACL", header)
        return not (function and function.group(1) in extension)

    rows = [row["insert"] for row in drift.run_sql(old, ROWS, "read the rows the migrations add")]
    used = [row["sequence"] for row in drift.run_sql(old, USED_SEQUENCES, "read the sequences")]
    if used:
        raise RuntimeError(f"A migration took numbers from {', '.join(used)}; add that to this script first.")
    triggers = [row["trigger"] + ";" for row in drift.run_sql(old, AUTH_TRIGGERS, "read the triggers on auth.users")]
    jobs = [(name.removeprefix("scheduled job "), *definition.split("\n"))
            for name, definition in sorted(drift.expected_jobs(root, old).items())]

    out = [HEADER.format(version=versions[-1], count=len(versions)), CLEAN_START, "\n", before]
    rows_added = False
    for header, text in objects:
        # Rows go in before any constraint or trigger exists, so nothing reacts to them. pg_dump does the same.
        if not rows_added and "Type: CONSTRAINT" in header:
            out.append("--\n-- The rows the migrations added\n--\n\n" + "\n".join(rows) + "\n\n")
            rows_added = True
        if ours(header):
            out.append(text)
    end = "".join(out).split("--\n-- PostgreSQL database dump complete")[0]
    for printed, written in AS_WRITTEN.items():
        if end.count(printed) != 1:
            raise RuntimeError(f"AS_WRITTEN is out of date: found {end.count(printed)} of {printed.strip()}")
        end = end.replace(printed, written)
    quote = lambda text: "'" + text.replace("'", "''") + "'"
    schedule = "\n".join(f"    perform cron.schedule({quote(name)}, {quote(cadence)}, {quote(command)});"
                         for name, cadence, command, _ in jobs)
    return end + f"""--
-- What the app adds to Supabase's own schemas
--

{chr(10).join(triggers)}

do $$
begin
  if exists (select from pg_extension where extname = 'pg_cron') then
{schedule}
    update teamup.import_worker_config set available = true, last_worker_run_at = clock_timestamp() where singleton;
  end if;
end $$;

{chr(10).join(f"reset {name};" for name in names)}
"""


def history(versions):
    lines = [", ".join(f"'{version}'" for version in versions[i:i + 6]) for i in range(0, len(versions), 6)]
    return HISTORY.format(count=len(versions), last=versions[-1],
                          versions=",\n".join(f"    {line}" for line in lines))


def point_tests_at(target, version):
    """The suite loads every migration first, and the line-length check leaves the combined file out."""
    path = ROOT / "tests" / "db" / "bootstrap.sql"
    lines = path.read_text().splitlines(keepends=True)
    includes = [i for i, line in enumerate(lines) if line.startswith("\\i supabase/migrations/")]
    lines[includes[0]:includes[-1] + 1] = [f"\\i {target.relative_to(ROOT).as_posix()}\n"]
    path.write_text("".join(lines))
    path = ROOT / "tests" / "check_sql_lines.py"
    path.write_text(re.sub(r'(?m)^LAST_EXEMPT = .*$', f'LAST_EXEMPT = "{version}"  # the combined file, which is '
                           "generated", path.read_text()))


def pg_dump(db, *options):
    text = subprocess.run(["pg_dump", "--no-owner", "--exclude-schema=auth", *options, db], check=True,
                          capture_output=True, text=True).stdout
    return re.sub(r"(?m)^\\(un)?restrict .*\n", "", text)


def differences(old, new):
    found = []
    for what, sql in {"object": drift.snapshot_sql(), "row": ROWS, "auth trigger": AUTH_TRIGGERS}.items():
        a, b = (drift.run_sql(db, sql, f"read each {what}") for db in (old, new))
        if what == "object":
            found += [line.replace("in production", "in the combined file").replace("production", "the combined file")
                      for line in drift.compare(drift.by_name(a), drift.by_name(b))]
        elif sorted(map(str, a)) != sorted(map(str, b)):
            found.append(f"The {what}s differ.")
    # Also the order of columns, comments on everything, and anything else pg_dump writes.
    if pg_dump(old, "--schema-only") != pg_dump(new, "--schema-only"):
        found.append("pg_dump writes the two databases differently.")
    return found


def main(argv):
    if len(argv) != 1 or argv[0] in ("-h", "--help"):
        print(__doc__, file=sys.stderr)
        return 2
    files = sorted(MIGRATIONS.glob("*.sql"))
    versions = [path.name.split("_", 1)[0] for path in files]
    subprocess.run([ROOT / "scripts" / "schema_snapshot.sh", "--check"], check=True)
    old, new = (f"tsunami_combine_{side}_{os.getpid()}" for side in ("old", "new"))
    try:
        drift.build_database(ROOT, old, set(versions))
        text = combined(ROOT, old, versions)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "combined.sql"
            path.write_text(text)
            subprocess.run(["createdb", new], check=True, capture_output=True)
            result = subprocess.run(["psql", "-X", "-q", "-1", "-v", "ON_ERROR_STOP=1", "-d", new,
                                     "-f", ROOT / "tests" / "auth_stub.sql", "-f", path],
                                    capture_output=True, text=True)
            if result.returncode:
                print(result.stderr, file=sys.stderr)
                return 1
        found = differences(old, new)
    finally:
        for db in (old, new):
            subprocess.run(["dropdb", "--if-exists", db], capture_output=True)
    if argv[0] != "--replace":
        out = Path(argv[0])
        out.write_text(text)
        out.with_name(f"{out.stem}_history.sql").write_text(history(versions))
    if found:
        print("The combined file does not build the same database:", *found, sep="\n- ", file=sys.stderr)
        return 1
    if argv[0] == "--replace":
        for path in files:
            path.unlink()
        target = MIGRATIONS / f"{versions[-1]}_combined.sql"
        target.write_text(text)
        (ROOT / "scripts" / "combined_history.sql").write_text(history(versions))
        point_tests_at(target, versions[-1])
        print(f"{target.relative_to(ROOT)} replaces {len(files)} files and builds the same database.")
    else:
        print(f"{argv[0]} builds the same database as the {len(files)} migrations.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
