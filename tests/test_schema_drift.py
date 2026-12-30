"""The nightly check that production's database matches the migrations (scripts/schema_drift.py).
Needs a local Postgres through the usual PG* variables, as tests/db_test.sql does. A database built from the migrations
stands in for production; each test changes one thing in it by hand and expects that one thing to be named.
Run: python3 -m unittest discover -s tests -p test_schema_drift.py"""

import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import check_live_backend as live
import schema_drift as drift

TEMPLATE = f"tsunami_drift_live_{os.getpid()}"
VERSIONS = live.repo_migrations(ROOT)


def psql(db, sql):
    subprocess.run(["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", db, "-c", sql],
                   check=True, capture_output=True, text=True)


def record(db, versions):
    """What Supabase keeps in production: which migrations ran, and the scheduled jobs."""
    values = ", ".join(f"('{version}')" for version in versions)
    psql(db, "create schema supabase_migrations; create table supabase_migrations.schema_migrations (version text); "
             f"insert into supabase_migrations.schema_migrations values {values}")
    psql(db, "create schema cron; create table cron.job (jobname text, schedule text, command text, active boolean)")
    for name, definition in drift.expected_jobs(ROOT, db).items():
        schedule, command, _ = definition.split("\n")
        psql(db, "insert into cron.job values "
                 f"('{name.removeprefix('scheduled job ')}', '{schedule}', $sql${command}$sql$, true)")


class SchemaDriftTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        drift.build_database(ROOT, TEMPLATE, VERSIONS)
        record(TEMPLATE, VERSIONS)

    @classmethod
    def tearDownClass(cls):
        subprocess.run(["dropdb", "--if-exists", TEMPLATE], check=True, capture_output=True)

    def drift_after(self, sql):
        """The differences reported once production has had this run on it by hand."""
        db = f"{TEMPLATE}_changed"
        subprocess.run(["createdb", "-T", TEMPLATE, db], check=True, capture_output=True)
        try:
            if sql:
                psql(db, sql)
            return drift.check(ROOT, db)
        finally:
            subprocess.run(["dropdb", db], check=True, capture_output=True)

    def test_an_untouched_production_has_no_differences(self):
        result = self.drift_after("")
        self.assertEqual(result.differences, [])
        self.assertEqual(result.waiting, [])

    def test_each_kind_of_hand_made_change_is_named(self):
        cases = [
            ("create table public.scratch (id int)", ["Only in production: table public.scratch",
                                                      "Only in production: column public.scratch.id",
                                                      "Only in production: access for anon to table public.scratch",
                                                      "Only in production: access for authenticated to table public.scratch",
                                                      "Only in production: access for service_role to table public.scratch"]),
            ("alter table public.practices add column scratch int",
             ["Only in production: column public.practices.scratch"]),
            ("alter table public.settings alter column hold_minutes set default 36",
             ["Differs: column public.settings.hold_minutes"]),
            ("alter table public.settings add constraint scratch check (hold_minutes > 0)",
             ["Only in production: constraint scratch on public.settings"]),
            ("create index scratch_index on public.signups (practice_id, id)",
             ["Only in production: index public.scratch_index"]),
            ("alter table public.signups disable row level security", ["Differs: table public.signups"]),
            ("create policy scratch on public.signups for select using (true)",
             ["Only in production: policy scratch on public.signups"]),
            ("grant execute on function public.prune_old_records() to anon",
             ["Only in production: access for anon to function public.prune_old_records()"]),
            ("grant select (id) on public.email_outbox to service_role",
             ["Only in production: access for service_role to column public.email_outbox.id"]),
            ("drop function public.prune_teamup_imports()",
             ["Missing in production: function public.prune_teamup_imports()",
              "Missing in production: access for service_role to function public.prune_teamup_imports()"]),
            ("create or replace function public.prune_old_records() returns jsonb language sql as 'select null::jsonb'",
             ["Differs: function public.prune_old_records()"]),
            ("drop trigger on_auth_user_created on auth.users",
             ["Missing in production: trigger on_auth_user_created on auth.users"]),
            ("alter default privileges in schema public grant truncate on tables to anon",
             ["Differs: default access for anon to new tables in public"]),
            ("create schema scratch", ["Only in production: schema scratch"]),
            ("comment on table public.signups is 'a harmless change'",
             ["Only in production: comment on table public.signups"]),
        ]
        # All at once, because each comparison builds a database. Nothing else may be reported.
        found = self.drift_after("; ".join(sql for sql, _ in cases)).differences
        self.assertEqual(sorted(found), sorted(line for _, lines in cases for line in lines))

    def test_the_function_supabase_adds_to_turn_on_row_security_is_expected(self):
        sql = ("create function public.rls_auto_enable() returns event_trigger language plpgsql as 'begin end'; "
               "revoke all on function public.rls_auto_enable() from public, anon, authenticated")
        self.assertEqual(self.drift_after(sql).differences, [])

    def test_a_merged_migration_not_deployed_yet_is_not_a_difference(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            for name in ("scripts", "tests"):
                (root / name).symlink_to(ROOT / name)
            shutil.copytree(ROOT / "supabase" / "migrations", root / "supabase" / "migrations")
            (root / "supabase" / "migrations" / "20990101000000_next.sql").write_text("create table public.next ();")
            result = drift.check(root, TEMPLATE)
        self.assertEqual(result.differences, [])
        self.assertEqual(result.waiting, ["20990101000000"])

    def test_a_migration_main_does_not_have_is_a_difference(self):
        sql = "insert into supabase_migrations.schema_migrations values ('20990101000000')"
        self.assertEqual(self.drift_after(sql).differences, ["Only in production: migration 20990101000000"])

    def test_scheduled_jobs_are_compared_with_the_restore_script(self):
        jobs = drift.expected_jobs(ROOT, TEMPLATE)
        self.assertEqual(jobs["scheduled job old-records-retention"],
                         "47 11 * * *\nselect public.prune_old_records()\nt")
        changed = {**jobs, "scheduled job scratch": "* * * * *\nselect 1\nt"}
        del changed["scheduled job expire-holds"]
        changed["scheduled job money-check"] = "0 0 1 1 *\nselect public.request_money_check()\nt"
        self.assertEqual(drift.compare(jobs, changed), [
            "Missing in production: scheduled job expire-holds",
            "Differs: scheduled job money-check",
            "Only in production: scheduled job scratch",
        ])

    def test_the_report_never_shows_a_definition(self):
        """The repo and its issues are public, and something added by hand could hold a key."""
        result = self.drift_after("create function public.scratch() returns text language sql as $$ select 'sk_secret' $$")
        report = drift.report(result)
        self.assertIn("function public.scratch()", report)
        self.assertNotIn("sk_secret", report)


class PostgresVersionTests(unittest.TestCase):
    def test_a_different_major_version_stops_the_check(self):
        with self.assertRaisesRegex(RuntimeError, "Production runs Postgres 18 and the comparison database 17"):
            drift.same_postgres([{"postgres": 18}], [{"postgres": 17}])
        drift.same_postgres([{"postgres": 17}], [{"postgres": 17}])

    def test_ci_workflows_match_supabase_config_major_version(self):
        config = (ROOT / "supabase/config.toml").read_text()
        match = re.search(r"^\s*major_version\s*=\s*(\d+)", config, re.M)
        self.assertIsNotNone(match, "supabase/config.toml should declare db major_version")
        expected = match.group(1)
        mismatches = []
        for workflow in sorted((ROOT / ".github/workflows").glob("*.yml")):
            text = workflow.read_text()
            for found in re.findall(r"postgres:(\d+)-", text):
                if found != expected:
                    mismatches.append(f"{workflow.name}: postgres:{found}-* (expected {expected})")
            for found in re.findall(r"postgresql-(?:client-)?(\d+)\b", text):
                if found != expected:
                    mismatches.append(f"{workflow.name}: postgresql-{found} (expected {expected})")
        self.assertEqual(mismatches, [])


class CommandTests(unittest.TestCase):
    URL = "postgresql://postgres.vpmfdpfyziyjyicebbcc:not-a-real-password@aws-0-us-west-2.pooler.supabase.com:5432/postgres"

    def run_main(self, url, result=None, error=None):
        def check(root, db):
            if error:
                raise error
            return result
        out, err = io.StringIO(), io.StringIO()
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {"SUPABASE_DB_URL": url}), \
                patch.object(drift, "check", check), redirect_stdout(out), redirect_stderr(err):
            path = Path(folder) / "report.md"
            code = drift.main([str(path)])
            return code, path.read_text() if path.exists() else None, out.getvalue() + err.getvalue()

    def test_a_match_succeeds_and_mentions_what_is_waiting(self):
        code, report, _ = self.run_main(self.URL, drift.Result([], ["20261223200000"]))
        self.assertEqual(code, 0)
        self.assertIn("20261223200000", report)

    def test_a_difference_exits_1_with_a_report(self):
        code, report, _ = self.run_main(self.URL, drift.Result(["Differs: table public.signups"], []))
        self.assertEqual(code, 1)
        self.assertIn("- Differs: table public.signups", report)

    def test_not_being_able_to_check_is_not_reported_as_a_difference(self):
        for url, error in (("", None), ("postgresql://localhost/postgres", None), (self.URL, RuntimeError("no answer"))):
            with self.subTest(url=bool(url), error=error):
                code, report, printed = self.run_main(url, drift.Result([], []), error)
                self.assertEqual(code, 2)
                self.assertIsNone(report)
                self.assertNotIn("not-a-real-password", printed)


if __name__ == "__main__":
    unittest.main()
