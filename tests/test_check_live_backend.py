"""The publish workflow's check that production already has what the site needs (scripts/check_live_backend.py).
Run: python3 -m unittest discover -s tests -p test_check_live_backend.py"""

import io
import os
import subprocess
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from urllib.error import HTTPError
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import check_live_backend as live

DB_URL = "postgresql://postgres.vpmfdpfyziyjyicebbcc:not-a-real-password@aws-0-us-west-2.pooler.supabase.com:5432/postgres"
STAGING_DB_URL = "postgresql://postgres.itiytjxbshskghtlicbk:not-a-real-password@aws-0-us-west-2.pooler.supabase.com:5432/postgres"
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
    """A stand-in HTTP probe: function name -> (status, body); unlisted functions reject GET."""
    asked = []

    def probe(url, anon_key):
        asked.append((url, anon_key))
        name = url.rsplit("/", 1)[-1]
        return statuses.get(name, (405, None))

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


class ProjectTests(unittest.TestCase):
    def test_reads_the_project_from_a_session_pooler_or_direct_url(self):
        for url in (DB_URL,
                    "postgres://postgres.vpmfdpfyziyjyicebbcc:pw@aws-1-us-east-1.pooler.supabase.com:6543/postgres",
                    "postgresql://postgres:pw@db.vpmfdpfyziyjyicebbcc.supabase.co:5432/postgres",
                    "postgresql://postgres:p%40ss@db.vpmfdpfyziyjyicebbcc.supabase.co/postgres?sslmode=require"):
            with self.subTest(url=url.split("@", 1)[1]):
                self.assertEqual(live.project_from_db_url(url), "vpmfdpfyziyjyicebbcc")

    def test_refuses_a_url_that_names_no_supabase_project(self):
        for url in ("postgresql://postgres:pw@localhost:5432/postgres",
                    "postgresql://postgres.vpmfdpfyziyjyicebbcc:pw@db.example.com:5432/postgres",
                    "postgresql://postgres:pw@db.short.supabase.co/postgres", "not a url"):
            with self.subTest(url=url.split("@", 1)[-1]):
                with self.assertRaises(ValueError) as caught:
                    live.project_from_db_url(url)
                self.assertNotIn("pw", str(caught.exception))


class CheckTests(unittest.TestCase):
    def setUp(self):
        self.migrations = live.repo_migrations(ROOT)
        self.functions = live.repo_functions(ROOT)

    def test_passes_when_production_has_every_migration_and_function(self):
        run, _ = psql_returning(self.migrations)
        probe, asked = probe_from({})
        self.assertEqual(live.check(ROOT, DB_URL, run=run, probe=probe), [])
        self.assertEqual(sorted(asked), sorted((f"{BASE}/functions/v1/{name}", live.site_anon_key(ROOT))
                                               for name in self.functions))

    def test_production_ahead_of_the_repo_is_fine(self):
        run, _ = psql_returning(self.migrations + ["29991231000000"])
        probe, _ = probe_from({})
        self.assertEqual(live.check(ROOT, DB_URL, run=run, probe=probe), [])

    def test_names_each_migration_not_yet_applied(self):
        earlier, newest = "20990101000000", "20990102000000"
        run, _ = psql_returning(self.migrations)
        probe, _ = probe_from({})
        with patch.object(live, "repo_migrations", return_value=[*self.migrations, earlier, newest]):
            problems = live.check(ROOT, DB_URL, run=run, probe=probe)
        self.assertEqual(len(problems), 2)
        self.assertTrue(any(earlier in p for p in problems) and any(newest in p for p in problems), problems)

    def test_names_a_function_that_is_not_deployed(self):
        run, _ = psql_returning(self.migrations)
        probe, _ = probe_from({"send-refunds": NOT_FOUND})
        problems = live.check(ROOT, DB_URL, run=run, probe=probe)
        self.assertEqual(len(problems), 1)
        self.assertIn("send-refunds", problems[0])

    def test_success_and_method_not_allowed_count_as_deployed(self):
        run, _ = psql_returning(self.migrations)
        probe, _ = probe_from({"create-checkout": (200, None), "stripe-webhook": (405, None)})
        self.assertEqual(live.check(ROOT, DB_URL, run=run, probe=probe), [])

    def test_an_unreachable_or_failing_backend_stops_the_publish(self):
        run, _ = psql_returning(self.migrations)
        for answer in ((503, None), (0, None), (401, {"message": "Invalid JWT"})):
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
        for stderr in (f'psql: error: connection to "{DB_URL}" failed: timeout\nmore detail',
                       'psql: error: invalid percent-encoded token: "example%zzpassword"'):
            with self.subTest(stderr=stderr):
                run, _ = psql_returning([], code=2, stderr=stderr)
                probe, _ = probe_from({})
                problems = live.check(ROOT, DB_URL, run=run, probe=probe)
                self.assertEqual(problems, ["Could not read production's migrations (psql exit 2)."])

    def test_a_database_secret_for_another_project_stops_before_reading_or_probing_either(self):
        run, calls = psql_returning(self.migrations)
        probe, asked = probe_from({})
        problems = live.check(ROOT, STAGING_DB_URL, run=run, probe=probe)
        self.assertEqual(len(problems), 1)
        self.assertIn("itiytjxbshskghtlicbk", problems[0])
        self.assertIn("vpmfdpfyziyjyicebbcc", problems[0])
        self.assertNotIn("not-a-real-password", problems[0])
        self.assertEqual((calls, asked), ([], []))

    def test_a_database_secret_that_names_no_project_stops_before_reading_or_probing(self):
        run, calls = psql_returning(self.migrations)
        probe, asked = probe_from({})
        problems = live.check(ROOT, "postgresql://postgres:not-a-real-password@localhost:5432/postgres", run=run, probe=probe)
        self.assertEqual(len(problems), 1)
        self.assertIn("SUPABASE_DB_URL", problems[0])
        self.assertNotIn("not-a-real-password", problems[0])
        self.assertEqual((calls, asked), ([], []))

    def test_missing_anon_jwt_stops_the_publish_without_probing(self):
        run, _ = psql_returning(self.migrations)
        probe, _ = probe_from({})
        with patch.object(live, "site_anon_key", side_effect=ValueError("site/config.js has no public anon JWT")):
            self.assertEqual(live.check(ROOT, DB_URL, run=run, probe=probe), ["site/config.js has no public anon JWT"])


class ProbeTests(unittest.TestCase):
    def test_sends_public_anon_token_with_get(self):
        with patch.object(live.urllib.request, "urlopen") as urlopen:
            urlopen.side_effect = HTTPError(BASE, 405, "Method Not Allowed", {}, io.BytesIO(b""))
            self.assertEqual(live.probe(BASE, "public.jwt.token"), (405, None))
        request = urlopen.call_args.args[0]
        self.assertEqual(request.get_method(), "GET")
        self.assertEqual(request.get_header("Authorization"), " ".join(("Bearer", "public.jwt.token")))

    def test_rejects_a_missing_or_malformed_anon_key(self):
        for text in ('supabaseAnonKey: ""', 'supabaseAnonKey: "not-a-jwt"', "nothing"):
            with self.subTest(text=text), patch.object(Path, "read_text", return_value=text), self.assertRaises(ValueError):
                live.site_anon_key(ROOT)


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
            self.assertEqual(live.main([]), live.NOT_YET)
        self.assertIn("20991231000000", err.getvalue())

    def exit_code(self, versions, statuses, code=0):
        run, _ = psql_returning(versions, code=code)
        probe, _ = probe_from(statuses)
        problems = live.check(ROOT, DB_URL, run=run, probe=probe)
        with patch.dict(os.environ, {"SUPABASE_DB_URL": DB_URL}), patch.object(live, "check", return_value=problems), \
             redirect_stderr(io.StringIO()):
            return live.main([])

    def test_only_a_backend_still_to_be_deployed_counts_as_not_yet(self):
        every = live.repo_migrations(ROOT)
        self.assertEqual(self.exit_code(every[:-1], {}), live.NOT_YET)
        self.assertEqual(self.exit_code(every, {"send-refunds": NOT_FOUND}), live.NOT_YET)
        self.assertEqual(self.exit_code(every[:-1], {"send-refunds": (503, None)}), 1)
        self.assertEqual(self.exit_code([], {}, code=2), 1)

    def test_says_what_it_checked_when_everything_is_there(self):
        with patch.dict(os.environ, {"SUPABASE_DB_URL": DB_URL}), patch.object(live, "check", return_value=[]), \
             redirect_stdout(io.StringIO()) as out:
            self.assertEqual(live.main([]), 0)
        self.assertIn("migrations", out.getvalue())

    def test_project_ref_prints_the_one_project_without_checking_it(self):
        with patch.dict(os.environ, {"SUPABASE_DB_URL": DB_URL}), patch.object(live, "check") as check, \
             redirect_stdout(io.StringIO()) as out:
            self.assertEqual(live.main(["--project-ref"]), 0)
            check.assert_not_called()
        self.assertEqual(out.getvalue(), "vpmfdpfyziyjyicebbcc\n")

    def test_project_ref_refuses_a_secret_for_another_project(self):
        with patch.dict(os.environ, {"SUPABASE_DB_URL": STAGING_DB_URL}), \
             redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
            self.assertEqual(live.main(["--project-ref"]), 1)
        self.assertEqual(out.getvalue(), "")
        self.assertNotIn("not-a-real-password", err.getvalue())


if __name__ == "__main__":
    unittest.main()
