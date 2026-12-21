"""The publish workflow's check that production already has what the site needs (scripts/check_live_backend.py).
Run: python3 -m unittest discover -s tests -p test_check_live_backend.py"""

import io
import os
import subprocess
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import check_live_backend as live

DB_URL = "postgresql://postgres.ref:not-a-real-password@pooler.example.invalid:5432/postgres"
BASE = "https://vpmfdpfyziyjyicebbcc.supabase.co"
NOT_FOUND = (404, {"code": "NOT_FOUND", "message": "Requested function was not found"})


def psql_returning(versions, code=0, stderr=""):
    """A stand-in for subprocess.run that answers the applied-migrations query."""
    calls = []

    def run(args, **kwargs):
        calls.append((args, kwargs))
        return subprocess.CompletedProcess(args, code, stdout="\n".join(versions) + "\n", stderr=stderr)

    return run, calls


def probe_from(statuses):
    """A stand-in HTTP probe: function name -> (status, body); anything unlisted is deployed (401, as for a signed-out call)."""
    asked = []

    def probe(url):
        asked.append(url)
        name = url.rsplit("/", 1)[-1]
        return statuses.get(name, (401, {"code": "UNAUTHORIZED_NO_AUTH_HEADER"}))

    return probe, asked


class RepoInventoryTests(unittest.TestCase):
    def test_lists_every_migration_version_and_every_deployable_function(self):
        files = sorted(p.name for p in (ROOT / "supabase" / "migrations").glob("*.sql"))
        self.assertEqual(live.repo_migrations(ROOT), [name.split("_", 1)[0] for name in files])
        functions = live.repo_functions(ROOT)
        self.assertIn("create-checkout", functions)
        self.assertIn("stripe-webhook", functions)
        self.assertFalse([f for f in functions if f.startswith("_")], "shared code is not a function")

    def test_reads_the_backend_the_published_site_will_call(self):
        self.assertEqual(live.site_backend(ROOT), BASE)

    def test_refuses_a_config_that_is_not_a_supabase_project_url(self):
        for text in ('supabaseUrl: "http://vpmfdpfyziyjyicebbcc.supabase.co"', 'supabaseUrl: "https://evil.example/"', "nothing"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                live.backend_from_config(text)


class CheckTests(unittest.TestCase):
    def setUp(self):
        self.migrations = live.repo_migrations(ROOT)
        self.functions = live.repo_functions(ROOT)

    def test_passes_when_production_has_every_migration_and_function(self):
        run, _ = psql_returning(self.migrations)
        probe, asked = probe_from({})
        self.assertEqual(live.check(ROOT, DB_URL, run=run, probe=probe), [])
        self.assertEqual(sorted(asked), sorted(f"{BASE}/functions/v1/{name}" for name in self.functions))

    def test_production_ahead_of_the_repo_is_fine(self):
        run, _ = psql_returning(self.migrations + ["29991231000000"])
        probe, _ = probe_from({})
        self.assertEqual(live.check(ROOT, DB_URL, run=run, probe=probe), [])

    def test_names_each_migration_not_yet_applied(self):
        newest, earlier = self.migrations[-1], self.migrations[-2]
        run, _ = psql_returning([v for v in self.migrations if v not in (newest, earlier)])
        probe, _ = probe_from({})
        problems = live.check(ROOT, DB_URL, run=run, probe=probe)
        self.assertEqual(len(problems), 2)
        self.assertTrue(any(earlier in p for p in problems) and any(newest in p for p in problems), problems)

    def test_names_a_function_that_is_not_deployed(self):
        run, _ = psql_returning(self.migrations)
        probe, _ = probe_from({"send-refunds": NOT_FOUND})
        problems = live.check(ROOT, DB_URL, run=run, probe=probe)
        self.assertEqual(len(problems), 1)
        self.assertIn("send-refunds", problems[0])

    def test_any_answer_from_a_deployed_function_counts(self):
        run, _ = psql_returning(self.migrations)
        probe, _ = probe_from({"create-checkout": (200, None), "stripe-webhook": (405, None), "send-refunds": (401, None)})
        self.assertEqual(live.check(ROOT, DB_URL, run=run, probe=probe), [])

    def test_an_unreachable_or_failing_backend_stops_the_publish(self):
        run, _ = psql_returning(self.migrations)
        for answer in ((503, None), (0, None)):
            probe, _ = probe_from({"create-checkout": answer})
            with self.subTest(answer=answer):
                problems = live.check(ROOT, DB_URL, run=run, probe=probe)
                self.assertEqual(len(problems), 1)
                self.assertIn("create-checkout", problems[0])

    def test_reads_production_in_a_read_only_transaction(self):
        run, calls = psql_returning(self.migrations)
        probe, _ = probe_from({})
        live.check(ROOT, DB_URL, run=run, probe=probe)
        self.assertEqual(len(calls), 1)
        args, kwargs = calls[0]
        self.assertIn("default_transaction_read_only=on", kwargs["env"]["PGOPTIONS"])
        self.assertIn("supabase_migrations.schema_migrations", " ".join(args))

    def test_a_failed_database_read_stops_the_publish_without_showing_the_secret(self):
        run, _ = psql_returning([], code=2, stderr=f'psql: error: connection to "{DB_URL}" failed: timeout\nmore detail')
        probe, _ = probe_from({})
        problems = live.check(ROOT, DB_URL, run=run, probe=probe)
        self.assertEqual(len(problems), 1)
        self.assertNotIn("not-a-real-password", problems[0])
        self.assertNotIn(DB_URL, problems[0])


class MainTests(unittest.TestCase):
    def test_missing_secret_fails_before_any_network(self):
        with patch.dict(os.environ, {}, clear=True), patch.object(live, "check") as check, \
             redirect_stderr(io.StringIO()) as err:
            self.assertEqual(live.main([]), 1)
            check.assert_not_called()
        self.assertIn("SUPABASE_DB_URL", err.getvalue())

    def test_reports_problems_and_exits_nonzero(self):
        with patch.dict(os.environ, {"SUPABASE_DB_URL": DB_URL}), \
             patch.object(live, "check", return_value=["Migration 20991231000000 is not applied in production."]), \
             redirect_stderr(io.StringIO()) as err, redirect_stdout(io.StringIO()):
            self.assertEqual(live.main([]), 1)
        self.assertIn("20991231000000", err.getvalue())

    def test_says_what_it_checked_when_everything_is_there(self):
        with patch.dict(os.environ, {"SUPABASE_DB_URL": DB_URL}), patch.object(live, "check", return_value=[]), \
             redirect_stdout(io.StringIO()) as out:
            self.assertEqual(live.main([]), 0)
        self.assertIn("migrations", out.getvalue())


if __name__ == "__main__":
    unittest.main()
