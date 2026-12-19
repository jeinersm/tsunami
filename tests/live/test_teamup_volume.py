import unittest
from unittest.mock import patch

from teamup_volume import PRODUCTION_REF, require_empty_project, staging_url


class TeamUpVolumeSafety(unittest.TestCase):
    def test_only_a_nonproduction_project_ref_can_be_used(self):
        staging_ref = "abcdefghijk123456789"
        self.assertEqual(staging_url(staging_ref), f"https://{staging_ref}.supabase.co")
        for ref in (PRODUCTION_REF, "not-a-project-ref", "https://example.test"):
            with self.subTest(ref=ref), self.assertRaises(ValueError):
                staging_url(ref)

    @patch("teamup_volume.sql")
    def test_existing_data_in_any_report_or_run_refuses_to_publish(self, sql):
        tables = ("customers", "memberships", "attendances", "invoices", "account_credits", "imports", "import_runs")
        staging_ref = "abcdefghijk123456789"
        for occupied in tables:
            with self.subTest(table=occupied):
                sql.return_value = [{table: int(table == occupied) for table in tables}]
                with self.assertRaises(RuntimeError):
                    require_empty_project(staging_ref)
                self.assertEqual(sql.call_args.args[0], staging_ref)
                self.assertIn(f"teamup.{occupied}", sql.call_args.args[1])
        sql.return_value = [dict.fromkeys(tables, 0)]
        require_empty_project(staging_ref)
