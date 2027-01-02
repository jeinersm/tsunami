"""The check from outside that opens a GitHub issue when something stops working (scripts/check_alerts.py). The
database's own 5-minute check is tested in tests/db_test.sql.
The database parts need a local Postgres through the usual PG* variables, as tests/db_test.sql does.
Run: python3 -m unittest discover -s tests -p test_alerts.py"""

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import check_alerts as alerts
import check_live_backend as live
import schema_drift as drift

DB = f"tsunami_alerts_{os.getpid()}"
RUN = "https://github.com/example/run/1"


class FindTests(unittest.TestCase):
    """gh issue list --app finds nothing, so this must ask the API for what the workflow's own account opened."""

    def test_finds_the_open_issue_it_opened(self):
        listed = [{"number": 7, "title": "Another", "body": ""}, {"number": 8, "title": alerts.TITLE, "body": "x"}]
        with patch.dict(os.environ, {"GH_REPO": "o/r"}), \
                patch.object(alerts, "gh", return_value=json.dumps(listed)) as gh:
            self.assertEqual(alerts.Issues().find(), (8, "x"))
        self.assertEqual(gh.call_args.args[0], "api")
        self.assertIn("repos/o/r/issues?state=open&creator=github-actions%5Bbot%5D", gh.call_args.args[1])


class FakeIssues:
    """The one open issue, as GitHub would keep it between runs."""

    def __init__(self):
        self.body, self.comments, self.closed, self.opened = None, [], 0, 0

    def find(self):
        return None if self.body is None else (7, self.body)

    def create(self, body):
        self.body, self.opened = body, self.opened + 1
        return 7

    def edit(self, number, body):
        self.body = body

    def comment(self, number, text):
        self.comments.append(text)

    def close(self, number, text):
        self.comments.append(text)
        self.body, self.closed = None, self.closed + 1


class ReportingTests(unittest.TestCase):
    def setUp(self):
        self.issues = FakeIssues()

    def run_with(self, *problems):
        alerts.report(list(problems), self.issues, RUN)

    def test_nothing_wrong_opens_nothing(self):
        self.run_with()
        self.assertEqual((self.issues.opened, self.issues.comments), (0, []))

    def test_a_problem_that_goes_on_is_reported_once(self):
        self.run_with("site")
        self.run_with("site")
        self.assertEqual((self.issues.opened, self.issues.comments), (1, []))
        self.assertIn(alerts.PROBLEMS["site"], self.issues.body)

    def test_a_second_problem_is_a_comment_so_github_emails(self):
        self.run_with("site")
        self.run_with("site", "money")
        self.assertEqual(self.issues.comments, [f"Also: {alerts.PROBLEMS['money']} ({RUN})"])
        self.assertEqual(self.issues.opened, 1)

    def test_a_problem_that_comes_back_is_reported_again(self):
        self.run_with("site", "money")
        self.run_with("money")
        self.assertNotIn(alerts.PROBLEMS["site"], self.issues.body)
        self.run_with("site", "money")
        self.assertEqual(self.issues.comments, [f"Also: {alerts.PROBLEMS['site']} ({RUN})"])

    def test_when_all_is_well_the_issue_closes_once(self):
        self.run_with("site")
        self.run_with()
        self.run_with()
        self.assertEqual((self.issues.closed, self.issues.comments), (1, [f"Working again: the site. ({RUN})"]))

    def test_an_edited_issue_cannot_add_unknown_problems(self):
        self.issues.body = "<!-- open: site, nonsense -->"
        self.run_with()
        self.assertEqual(self.issues.comments, [f"Working again: the site. ({RUN})"])

    def test_every_problem_has_a_short_name(self):
        self.assertEqual(set(alerts.PROBLEMS), set(alerts.NAMES))


class OutsideTests(unittest.TestCase):
    def test_the_site_must_serve_the_app(self):
        good = lambda url: (200, '<script type="module" src="app.js"></script>')
        self.assertTrue(alerts.site_works("https://x.test", good))
        for answer in ((500, "app.js"), (0, ""), (200, "Project paused")):
            self.assertFalse(alerts.site_works("https://x.test", lambda url: answer), answer)

    def test_the_real_page_passes(self):
        page = (ROOT / "site" / "index.html").read_text()
        self.assertTrue(alerts.site_works("https://x.test", lambda url: (200, page)))

    def test_functions_answer_when_they_refuse_a_get(self):
        asked = []
        def probe(status):
            return lambda url, key: (asked.append(url), (status, None))[1]
        self.assertTrue(alerts.functions_work(ROOT, probe(405)))
        self.assertEqual({url.rsplit("/", 1)[-1] for url in asked}, set(alerts.FUNCTIONS))
        self.assertLessEqual(set(alerts.FUNCTIONS), set(live.repo_functions(ROOT)))
        for status in (0, 401, 404, 503):
            self.assertFalse(alerts.functions_work(ROOT, probe(status)), status)

    def test_the_app_can_read_from_the_database(self):
        self.assertTrue(alerts.database_answers(ROOT, lambda url, key: 200))
        for status in (0, 402, 503):
            self.assertFalse(alerts.database_answers(ROOT, lambda url, key: status), status)

    def test_one_bad_moment_is_not_a_problem(self):
        answers = iter([False, True])
        self.assertTrue(alerts.holds_up(lambda: next(answers), wait=lambda seconds: None))
        self.assertFalse(alerts.holds_up(lambda: False, wait=lambda seconds: None))

    def test_a_nightly_workflow_counts_by_its_latest_finished_run(self):
        runs = {"drift.yml": ["success"], "backup.yml": ["failure", "success"], "backup-freshness.yml": []}
        self.assertEqual(alerts.failed_workflows(lambda name: runs[name]), ["backup"])
        runs = {"drift.yml": ["timed_out"], "backup.yml": ["cancelled", "success"], "backup-freshness.yml": ["failure"]}
        self.assertEqual(alerts.failed_workflows(lambda name: runs[name]), ["backup", "drift"])

    def test_every_workflow_it_watches_exists(self):
        for name in alerts.WORKFLOWS:
            self.assertTrue((ROOT / ".github" / "workflows" / name).exists(), name)


class SiteUrlTests(unittest.TestCase):
    def test_extracts_primary_site_url_and_legacy_redirect(self):
        primary, moved = alerts.site_urls(ROOT)
        self.assertEqual(primary, "https://app.tsunamipolo.org")
        self.assertEqual(moved, "https://signup.tsunamipolo.org")


class DatabaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        drift.build_database(ROOT, DB, live.repo_migrations(ROOT))

    @classmethod
    def tearDownClass(cls):
        subprocess.run(["dropdb", "--if-exists", DB], check=True, capture_output=True)

    def sql(self, text):
        subprocess.run(["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-d", DB, "-c", text], check=True,
                       capture_output=True)

    def test_what_the_database_says(self):
        self.sql("insert into public.money_checks (days) values (3); "
                 "insert into public.app_health (name) values ('site')")
        self.assertEqual(alerts.database_problems(DB), [])
        self.sql("update public.app_health set checked_at = now() - interval '21 minutes'")
        self.assertEqual(alerts.database_problems(DB), ["alerts"])
        self.sql("update public.money_checks set ran_at = now() - interval '27 hours'")
        self.assertEqual(alerts.database_problems(DB), ["money_late", "alerts"])

    def test_no_answer_from_the_database(self):
        self.assertIsNone(alerts.database_problems(DB + "_missing"))


class SignedOutTests(unittest.TestCase):
    def test_no_workflow_reads_a_table_with_the_public_key(self):
        """Nothing answers it without signing in, so the backup's first step would fail and no backup would be made."""
        for path in sorted((ROOT / ".github/workflows").glob("*.yml")):
            for line in path.read_text().splitlines():
                if "apikey: $key" in line:
                    self.assertIn("/rest/v1/rpc/visitor_letter?", line, path.name)


if __name__ == "__main__":
    unittest.main()
