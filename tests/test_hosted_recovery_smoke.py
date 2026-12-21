import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.error import HTTPError
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import hosted_recovery_smoke as recovery

REF = "abcdefghijklmnopqrst"
IDS = [f"00000000-0000-0000-0000-{i:012d}" for i in range(1, 8)]
ROSTER_DENIAL = {"code": "P0001", "message": "Coaches and admins only."}


def fixture():
    return {
        "project_ref": REF, "anon_key": "public-key",
        "player": {"id": IDS[0], "email": "player@example.invalid", "password": "synthetic"},
        "staff": {"id": IDS[1], "email": "staff@example.invalid", "password": "synthetic",
                  "totp_secret": "JBSWY3DPEHPK3PXP"},
        "expected": {"booking_id": IDS[2], "practice_id": IDS[3], "plan_id": IDS[4],
                     "credit_id": IDS[5], "credit_left": 2, "balance_cents": 1500},
    }


class RecoverySmokeTests(unittest.TestCase):
    def test_guard_rejects_missing_unknown_and_production_targets(self):
        project = {"id": REF, "name": recovery.PROJECT_NAME}
        recovery.guard(REF, REF, project)
        for ref, confirmation, details in (
            ("", "", project), ("bad", "bad", project),
            (recovery.PRODUCTION_REF, recovery.PRODUCTION_REF, project),
            (REF, "", project), (REF, REF, {"id": REF, "name": "another project"}),
            (REF, REF, {"id": "different", "name": recovery.PROJECT_NAME}),
        ):
            with self.subTest(ref=ref, confirmation=confirmation, details=details):
                with self.assertRaises(ValueError):
                    recovery.guard(ref, confirmation, details)

    def test_guard_stops_before_network(self):
        with patch.object(recovery, "request") as http, patch.object(
            sys, "argv", ["smoke", recovery.PRODUCTION_REF, "missing", "--confirm-staging", recovery.PRODUCTION_REF]
        ):
            self.assertEqual(recovery.main(), 1)
            http.assert_not_called()

    def test_unknown_project_stops_before_fixture_or_auth(self):
        with patch.object(recovery, "request", return_value=(200, {"id": REF, "name": "unknown"})) as http, \
             patch.dict(os.environ, {"SUPABASE_ACCESS_TOKEN": "test-token"}), \
             patch.object(sys, "argv", ["smoke", REF, "missing", "--confirm-staging", REF]):
            self.assertEqual(recovery.main(), 1)
            self.assertEqual(http.call_count, 1)
            self.assertEqual(http.call_args.args[0], "GET")

    def test_fixture_must_be_private_synthetic_and_match_target(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.json"
            path.write_text(json.dumps(fixture()))
            os.chmod(path, 0o600)
            self.assertEqual(recovery.load_fixture(path, REF)["project_ref"], REF)
            os.chmod(path, 0o644)
            with self.assertRaises(ValueError):
                recovery.load_fixture(path, REF)
            os.chmod(path, 0o600)
            data = fixture()
            data["player"]["email"] = "player@example.com"
            path.write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                recovery.load_fixture(path, REF)
            data = fixture()
            data["project_ref"] = "zyxwvutsrqponmlkjihg"
            path.write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                recovery.load_fixture(path, REF)
            data = fixture()
            data["staff"]["id"] = data["player"]["id"].replace("-", "")
            path.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, "distinct identities"):
                recovery.load_fixture(path, REF)
            data = fixture()
            data["player"]["id"] = "not-a-uuid"
            path.write_text(json.dumps(data))
            with self.assertRaises(ValueError):
                recovery.load_fixture(path, REF)

    def test_uuid_equality_is_canonical(self):
        compact = "00000000000000000000000000000001"
        canonical = "00000000-0000-0000-0000-000000000001"
        self.assertTrue(recovery.uuid_equal(compact, canonical))
        self.assertFalse(recovery.uuid_equal("not-a-uuid", canonical))
        self.assertFalse(recovery.uuid_equal(canonical, IDS[1]))

    def test_smoke_checks_expected_values_and_mfa(self):
        data = fixture()
        def fake(method, url, key, body=None, bearer=None):
            if "grant_type=password" in url:
                role = "player" if body["email"] == data["player"]["email"] else "staff"
                return 200, {"user": {"id": data[role]["id"]}, "access_token": role}
            if "/signups?" in url:
                e = data["expected"]
                return 200, [{"id": e["booking_id"].replace("-", ""),
                              "user_id": IDS[0].replace("-", ""), "practice_id": e["practice_id"].replace("-", ""),
                              "status": "confirmed"}]
            if url.endswith("/my_membership"):
                return 200, {"active": True, "plan_id": IDS[4].replace("-", ""),
                             "credits": [{"id": IDS[5].replace("-", ""), "left": 2}]}
            if url.endswith("/my_account_credit"):
                return 200, {"balance": 1500}
            if url.endswith("/staff_roster"):
                return (200, [{"user_id": IDS[0]}]) if bearer == 'aal2' else (400, ROSTER_DENIAL)
            if "/profiles?" in url:
                return 200, [{"id": IDS[0], "role": "player"}]
            if url.endswith("/auth/v1/user"):
                return 200, {"factors": [{"id": IDS[6], "factor_type": "totp", "status": "verified"}]}
            if url.endswith("/challenge"):
                return 200, {"id": "challenge"}
            if url.endswith("/verify"):
                return 200, {"access_token": "aal2"}
            raise AssertionError(url)

        checks = recovery.smoke(REF, data, fake)
        self.assertEqual(len(checks), 9)
        self.assertTrue(all(result == "passed" for result in checks.values()), checks)
        data["expected"]["balance_cents"] = 1
        self.assertEqual(recovery.smoke(REF, data, fake)["restored account credit"], "failed")

    def test_profile_role_must_be_exactly_player(self):
        data = fixture()

        def fake(method, url, key, body=None, bearer=None):
            if "grant_type=password" in url:
                role = "player" if body["email"] == data["player"]["email"] else "staff"
                return 200, {"user": {"id": data[role]["id"]}, "access_token": role}
            if "/signups?" in url:
                e = data["expected"]
                return 200, [{"id": e["booking_id"], "user_id": IDS[0],
                              "practice_id": e["practice_id"], "status": "confirmed"}]
            if url.endswith("/my_membership"):
                return 200, {"active": True, "plan_id": IDS[4], "credits": [{"id": IDS[5], "left": 2}]}
            if url.endswith("/my_account_credit"):
                return 200, {"balance": 1500}
            if url.endswith("/staff_roster"):
                return (400, ROSTER_DENIAL)
            if "/profiles?" in url:
                return 200, [{"id": IDS[0], "role": "coach"}]
            if url.endswith("/auth/v1/user"):
                return 200, {"factors": []}
            return 200, [] if method == "GET" else {}

        checks = {}
        with self.assertRaisesRegex(RuntimeError, "MFA factor"):
            recovery.smoke(REF, data, fake, checks)
        self.assertEqual(checks["player cannot read staff profile"], "failed")
        self.assertEqual(checks["player denied staff roster"], "passed")

    def test_mfa_retries_both_mismatch_fields_then_succeeds(self):
        data = fixture()
        challenge_count = {"value": 0}
        verify_count = {"value": 0}

        def fake(method, url, key, body=None, bearer=None):
            if "grant_type=password" in url:
                role = "player" if body["email"] == data["player"]["email"] else "staff"
                return 200, {"user": {"id": data[role]["id"]}, "access_token": role}
            if "/signups?" in url:
                e = data["expected"]
                return 200, [{"id": e["booking_id"], "user_id": IDS[0],
                              "practice_id": e["practice_id"], "status": "confirmed"}]
            if url.endswith("/my_membership"):
                return 200, {"active": True, "plan_id": IDS[4], "credits": [{"id": IDS[5], "left": 2}]}
            if url.endswith("/my_account_credit"):
                return 200, {"balance": 1500}
            if url.endswith("/staff_roster"):
                return (200, [{"user_id": IDS[0]}]) if bearer == 'aal2' else (400, ROSTER_DENIAL)
            if "/profiles?" in url:
                return 200, [{"id": IDS[0], "role": "player"}]
            if url.endswith("/auth/v1/user"):
                return 200, {"factors": [{"id": IDS[6], "factor_type": "totp", "status": "verified"}]}
            if url.endswith("/challenge"):
                challenge_count["value"] += 1
                return 200, {"id": f"challenge-{challenge_count['value']}"}
            if url.endswith("/verify"):
                verify_count["value"] += 1
                self.assertEqual(body["challenge_id"], f"challenge-{verify_count['value']}")
                if verify_count["value"] == 1:
                    return 400, {"error_code": "mfa_ip_address_mismatch"}
                if verify_count["value"] == 2:
                    return 403, {"code": "mfa_ip_address_mismatch"}
                return 200, {"access_token": "aal2"}
            raise AssertionError(url)

        checks = recovery.smoke(REF, data, fake)
        self.assertEqual(challenge_count["value"], 3)
        self.assertEqual(verify_count["value"], 3)
        self.assertEqual(checks["staff access after MFA"], "passed")

    def test_mfa_retry_is_bounded_and_mismatch_only(self):
        data = fixture()

        def mismatch_fake(method, url, key, body=None, bearer=None):
            if "grant_type=password" in url:
                role = "player" if body["email"] == data["player"]["email"] else "staff"
                return 200, {"user": {"id": data[role]["id"]}, "access_token": role}
            if "/signups?" in url:
                e = data["expected"]
                return 200, [{"id": e["booking_id"], "user_id": IDS[0],
                              "practice_id": e["practice_id"], "status": "confirmed"}]
            if url.endswith("/my_membership"):
                return 200, {"active": True, "plan_id": IDS[4], "credits": [{"id": IDS[5], "left": 2}]}
            if url.endswith("/my_account_credit"):
                return 200, {"balance": 1500}
            if url.endswith("/staff_roster"):
                return 400, ROSTER_DENIAL
            if "/profiles?" in url:
                return 200, [{"id": IDS[0], "role": "player"}]
            if url.endswith("/auth/v1/user"):
                return 200, {"factors": [{"id": IDS[6], "factor_type": "totp", "status": "verified"}]}
            if url.endswith("/challenge"):
                return 200, {"id": "challenge"}
            if url.endswith("/verify"):
                return 400, {"code": "mfa_ip_address_mismatch"}
            return 200, []

        challenge_count = {"value": 0}
        def exhausted_fake(method, url, key, body=None, bearer=None):
            if url.endswith("/challenge"):
                challenge_count["value"] += 1
            return mismatch_fake(method, url, key, body, bearer)

        with self.assertRaisesRegex(RuntimeError, "exhausted"):
            recovery.smoke(REF, data, exhausted_fake)
        self.assertEqual(challenge_count["value"], 5)

        with self.assertRaisesRegex(RuntimeError, "verification failed"):
            def unrelated_fake(method, url, key, body=None, bearer=None):
                if url.endswith("/verify"):
                    return 400, {"code": "invalid_totp"}
                return exhausted_fake(method, url, key, body, bearer)
            recovery.smoke(REF, data, unrelated_fake)
        self.assertEqual(challenge_count["value"], 6)

    def test_request_reads_json_error_response(self):
        url = "https://example.invalid/rest/v1/rpc/staff_roster"
        error = HTTPError(url, 400, "Bad Request", {}, io.BytesIO(json.dumps(ROSTER_DENIAL).encode()))
        with patch.object(recovery.urllib.request, "urlopen", side_effect=error):
            self.assertEqual(recovery.request("POST", url, "public-key"), (400, ROSTER_DENIAL))

    def test_unrelated_errors_do_not_count_as_denial(self):
        data = fixture()
        def fake(method, url, key, body=None, bearer=None):
            if "grant_type=password" in url:
                role = "player" if body["email"] == data["player"]["email"] else "staff"
                return 200, {"user": {"id": data[role]["id"]}, "access_token": role}
            if url.endswith("/staff_roster"):
                return roster_response
            if url.endswith("/auth/v1/user"):
                return 200, {"factors": []}
            return 200, [] if method == "GET" else {}
        for roster_response in (
            (400, {"code": "22023", "message": "Invalid argument."}),
            (400, {"code": "P0001", "message": "Unrelated application error."}),
            (401, {"code": "PGRST301", "message": "JWT expired."}),
            (404, {"code": "PGRST202", "message": "Function not found."}),
            (500, None),
        ):
            with self.subTest(response=roster_response):
                checks = {}
                with self.assertRaisesRegex(RuntimeError, "MFA factor"):
                    recovery.smoke(REF, data, fake, checks)
                self.assertEqual(checks["player denied staff roster"], "failed")
                self.assertEqual(checks["staff denied without MFA"], "failed")


if __name__ == "__main__":
    unittest.main()
