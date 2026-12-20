import unittest
from unittest.mock import patch

from teamup_volume import (
    EMPTY_PROJECT_TABLES,
    PRODUCTION_REF,
    management_api_url,
    parse_args,
    require_empty_project,
    staging_url,
    supabase_api_url,
    sql as run_sql,
    validate_saved_credentials,
)


class TeamUpVolumeSafety(unittest.TestCase):
    def test_only_a_nonproduction_project_ref_can_be_used(self):
        staging_ref = "abcdefghijk123456789"
        self.assertEqual(staging_url(staging_ref), f"https://{staging_ref}.supabase.co")
        for ref in (PRODUCTION_REF, "not-a-project-ref", "https://example.test"):
            with self.subTest(ref=ref), self.assertRaises(ValueError):
                staging_url(ref)

    def test_api_urls_are_scoped_to_the_validated_project(self):
        staging_ref = "abcdefghijk123456789"
        self.assertEqual(
            supabase_api_url(staging_ref, "/rest/v1/rpc/"),
            f"https://{staging_ref}.supabase.co/rest/v1/rpc/",
        )
        self.assertEqual(
            management_api_url(staging_ref, "api-keys"),
            f"https://api.supabase.com/v1/projects/{staging_ref}/api-keys",
        )
        with self.assertRaises(ValueError):
            supabase_api_url(PRODUCTION_REF, "auth/v1/user")
        with self.assertRaises(ValueError):
            management_api_url(PRODUCTION_REF, "api-keys")

    def test_saved_coach_credentials_must_match_the_disposable_project(self):
        staging_ref = "abcdefghijk123456789"
        coach = {
            "id": "12345678-1234-5678-1234-567812345678",
            "email": "tsunami-e2e-coach@example.com",
            "password": "test-password",
            "totp_secret": "test-secret",
        }
        live = {"url": staging_url(staging_ref), "coach": coach}
        self.assertIs(validate_saved_credentials(live, staging_ref), coach)
        with self.assertRaisesRegex(ValueError, "must be from the disposable project"):
            validate_saved_credentials({**live, "url": staging_url("zyxwvutsrqponmlkjihg")}, staging_ref)
        with self.assertRaisesRegex(ValueError, "credentials are incomplete"):
            validate_saved_credentials({"url": live["url"], "coach": {"email": coach["email"]}}, staging_ref)

    def test_import_requires_explicit_confirmation_of_the_exact_project(self):
        staging_ref = "abcdefghijk123456789"
        with self.assertRaises(SystemExit):
            parse_args(["credentials.json", staging_ref])
        with self.assertRaises(SystemExit):
            parse_args(["credentials.json", staging_ref, "--confirm-disposable-project", PRODUCTION_REF])
        args = parse_args([
            "credentials.json", staging_ref, "--confirm-disposable-project", staging_ref,
        ])
        self.assertEqual(args.project_ref, staging_ref)

    @patch("teamup_volume.subprocess.run")
    def test_sql_runner_uses_only_the_validated_project_ref(self, run):
        staging_ref = "abcdefghijk123456789"
        run.return_value.stdout = '{"rows": []}'
        self.assertEqual(run_sql(staging_ref, "select 1"), [])
        self.assertIn(staging_ref, run.call_args.args[0])
        run.reset_mock()
        with self.assertRaises(ValueError):
            run_sql(PRODUCTION_REF, "select 1")
        run.assert_not_called()

    @patch("teamup_volume.sql")
    def test_existing_data_in_any_import_target_refuses_to_stage(self, sql):
        staging_ref = "abcdefghijk123456789"
        for occupied in EMPTY_PROJECT_TABLES:
            with self.subTest(table=occupied):
                sql.return_value = [{
                    table.replace(".", "_"): int(table == occupied) for table in EMPTY_PROJECT_TABLES
                }]
                with self.assertRaises(RuntimeError):
                    require_empty_project(staging_ref)
                self.assertEqual(sql.call_args.args[0], staging_ref)
                self.assertIn(f"from {occupied}", sql.call_args.args[1])
        sql.return_value = [dict.fromkeys((table.replace(".", "_") for table in EMPTY_PROJECT_TABLES), 0)]
        require_empty_project(staging_ref)
        self.assertEqual(sql.call_count, len(EMPTY_PROJECT_TABLES) + 1)

    @patch("teamup_volume.sql")
    def test_production_project_is_rejected_before_empty_check(self, sql):
        with self.assertRaisesRegex(ValueError, "disposable staging project"):
            require_empty_project(PRODUCTION_REF)
        sql.assert_not_called()
