"""Test the Safari result workflow with recorded shapes of GitHub run and job responses."""

import os
import subprocess
import sys
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest.mock import call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import safari_ci

PASS = ("success", {"Run Safari journeys": "success", "Safari journeys passed": "success"})
FAIL = ("failure", {"Run Safari journeys": "failure", "Safari journeys passed": "skipped"})
CANCELED = ("cancelled", {})
# GitHub reports a failed run when it never assigned a Mac. Only the job says it was canceled.
NO_MAC = ("failure", {})
STUCK = ("success", {"Run Safari journeys": "success", "Safari journeys passed": "skipped"})
SETUP_FAILED = ("failure", {"Start the newest iPhone": "failure", "Run Safari journeys": "skipped"})
COMMIT = "0123456789abcdef0123456789abcdef01234567"


class SafariTests(unittest.TestCase):
    def run_checks(self, *attempts, apple_first=False):
        responses = []
        calls = []
        for run_id, (mac, (conclusion, steps)) in enumerate(attempts, 1):
            calls.extend([
                call("workflows/safari-on-a-mac.yml/dispatches", {
                    "ref": "main",
                    "inputs": {"mac": mac, "commit": COMMIT},
                    "return_run_details": True,
                }),
                call(f"runs/{run_id}"),
                call(f"runs/{run_id}"),
                call(f"runs/{run_id}/jobs"),
            ])
            responses.extend([
                {"workflow_run_id": run_id, "html_url": f"https://example.invalid/runs/{run_id}"},
                {"status": "queued", "conclusion": None, "head_sha": COMMIT},
                {"status": "completed", "conclusion": conclusion, "head_sha": COMMIT},
                {"jobs": [{
                    "conclusion": conclusion if steps else "cancelled",
                    "steps": [{"name": name, "conclusion": state} for name, state in steps.items()],
                }]},
            ])
        stdout = StringIO()
        with (
            patch.dict(os.environ, {"GITHUB_REF_NAME": "main", "GITHUB_SHA": COMMIT}),
            patch.object(safari_ci, "api", side_effect=responses) as api,
            patch.object(safari_ci.time, "sleep"),
            redirect_stdout(stdout),
        ):
            status = safari_ci.check_safari(apple_first)
        self.assertEqual(api.call_args_list, calls)
        return status, stdout.getvalue()

    def test_missing_intel_runner_and_passing_apple_run_pass_the_workflow(self):
        status, output = self.run_checks(("intel", NO_MAC), ("apple", PASS))
        self.assertEqual(status, 0)
        self.assertIn("Every journey passed", output)

    def test_failing_intel_tests_fail_without_another_attempt(self):
        status, output = self.run_checks(("intel", FAIL))
        self.assertEqual(status, 1)
        self.assertIn("::error::iPhone Safari reported a test failure", output)

    def test_failing_apple_tests_fail_after_an_unavailable_intel_runner(self):
        status, output = self.run_checks(("intel", NO_MAC), ("apple", FAIL))
        self.assertEqual(status, 1)
        self.assertIn("::error::iPhone Safari reported a test failure", output)

    def test_stalled_intel_simulator_tries_an_apple_mac(self):
        status, _ = self.run_checks(("intel", STUCK), ("apple", PASS))
        self.assertEqual(status, 0)

    def test_passing_intel_tests_need_no_apple_run(self):
        status, _ = self.run_checks(("intel", PASS))
        self.assertEqual(status, 0)

    def test_apple_setup_failure_fails_the_workflow(self):
        status, output = self.run_checks(("apple", SETUP_FAILED), apple_first=True)
        self.assertEqual(status, 1)
        self.assertIn("::error::iPhone Safari reported a setup or runner failure", output)

    def test_new_run_can_take_time_to_appear_in_the_api(self):
        missing = subprocess.CalledProcessError(1, "gh api")
        found = subprocess.CompletedProcess("gh api", 0, '{"status": "queued"}')
        with (
            patch.dict(os.environ, {"GITHUB_REPOSITORY": "example/tsunami"}),
            patch.object(safari_ci.subprocess, "run", side_effect=[missing, found]) as request,
            patch.object(safari_ci.time, "sleep") as wait,
        ):
            self.assertEqual(safari_ci.api("runs/1"), {"status": "queued"})
        self.assertEqual(request.call_count, 2)
        wait.assert_called_once_with(5)

    def test_a_failed_dispatch_response_never_launches_a_duplicate_attempt(self):
        missing = subprocess.CalledProcessError(1, "gh api")
        with (
            patch.dict(os.environ, {"GITHUB_REPOSITORY": "example/tsunami"}),
            patch.object(safari_ci.subprocess, "run", side_effect=missing) as request,
            patch.object(safari_ci.time, "sleep") as wait,
        ):
            with self.assertRaises(subprocess.CalledProcessError):
                safari_ci.api("workflows/safari-on-a-mac.yml/dispatches", {})
        request.assert_called_once()
        wait.assert_not_called()

    def test_an_advanced_branch_is_never_reported_as_the_requested_commit(self):
        stdout = StringIO()
        with (
            patch.dict(os.environ, {"GITHUB_REF_NAME": "main", "GITHUB_SHA": COMMIT}),
            patch.object(safari_ci, "api", side_effect=[
                {"workflow_run_id": 1, "html_url": "https://example.invalid/runs/1"},
                {"status": "completed", "conclusion": "success", "head_sha": "a" * 40},
            ]) as request,
            redirect_stdout(stdout),
        ):
            self.assertEqual(safari_ci.check_safari(), 0)
        self.assertEqual(request.call_count, 2)
        self.assertIn("The branch advanced", stdout.getvalue())
        self.assertNotIn("Every journey passed", stdout.getvalue())

    def test_no_mac_is_reported_without_claiming_the_tests_passed(self):
        status, output = self.run_checks(("intel", NO_MAC), ("apple", NO_MAC))
        self.assertEqual(status, 0)
        self.assertIn("::notice::Not tested. No Mac completed", output)
        self.assertNotIn("Every journey passed", output)

    def test_an_attempt_canceled_before_it_got_a_mac_tries_the_next_mac(self):
        status, _ = self.run_checks(("intel", CANCELED), ("apple", PASS))
        self.assertEqual(status, 0)

    def test_a_job_that_failed_without_starting_is_not_a_missing_mac(self):
        for jobs in ([], [{"conclusion": "failure", "steps": []}]):
            self.assertEqual(safari_ci.result(jobs), "setup or runner failure")


if __name__ == "__main__":
    unittest.main()
