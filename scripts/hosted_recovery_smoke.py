#!/usr/bin/env python3
"""Verify restored synthetic accounts through the staging project's public API."""

import argparse
import base64
import hashlib
import hmac
import json
import os
import re
import stat
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from uuid import UUID

PRODUCTION_REF = "vpmfdpfyziyjyicebbcc"
PROJECT_NAME = "SF Tsunami Staging"


def guard(ref, confirmation, project):
    if not re.fullmatch(r"[a-z0-9]{20}", ref or "") or ref == PRODUCTION_REF or confirmation != ref:
        raise ValueError("A confirmed, non-production staging project reference is required.")
    if project.get("id") != ref or project.get("name") != PROJECT_NAME:
        raise ValueError("Management API did not identify SF Tsunami Staging.")


def canonical_uuid(value):
    return UUID(str(value))


def uuid_equal(left, right):
    try:
        return canonical_uuid(left) == canonical_uuid(right)
    except (TypeError, ValueError, AttributeError):
        return False


def mfa_ip_address_mismatch(status, result):
    return (status >= 400 and isinstance(result, dict)
            and (result.get("error_code") or result.get("code")) == "mfa_ip_address_mismatch")


def request(method, url, key, body=None, bearer=None):
    headers = {"Authorization": f"Bearer {bearer or key}", "User-Agent": "tsunami-recovery-smoke"}
    if url.startswith("https://") and ".supabase.co/" in url:
        headers["apikey"] = key
    data = None if body is None else json.dumps(body).encode()
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            return response.status, json.loads(response.read() or b"null")
    except urllib.error.HTTPError as error:
        with error:
            try:
                return error.code, json.loads(error.read(16_384))
            except ValueError:
                return error.code, None


def roster_denied(status, body):
    return (status == 400 and isinstance(body, dict) and body.get("code") == "P0001"
            and body.get("message") == "Coaches and admins only.")


def load_fixture(path, ref):
    p = Path(path)
    if stat.S_IMODE(p.stat().st_mode) & 0o077:
        raise ValueError("Fixture credentials must not be accessible by group or others.")
    fixture = json.loads(p.read_text())
    if fixture["project_ref"] != ref:
        raise ValueError("Fixture belongs to another project.")
    for role in ("player", "staff"):
        user = fixture[role]
        canonical_uuid(user["id"])
        if not user["email"].endswith("@example.invalid") or not user["password"]:
            raise ValueError("Use synthetic example.invalid accounts.")
    for name in ("booking_id", "practice_id", "plan_id", "credit_id"):
        canonical_uuid(fixture["expected"][name])
    if uuid_equal(fixture["player"]["id"], fixture["staff"]["id"]):
        raise ValueError("The player and staff fixtures must have distinct identities.")
    if type(fixture["expected"]["credit_left"]) is not int or fixture["expected"]["credit_left"] < 1:
        raise ValueError("The fixture must include an unused pass.")
    if type(fixture["expected"]["balance_cents"]) is not int or fixture["expected"]["balance_cents"] < 1:
        raise ValueError("The fixture must include positive account credit.")
    if not fixture["anon_key"] or not fixture["staff"]["totp_secret"]:
        raise ValueError("Missing staging credentials.")
    return fixture


def totp(secret):
    key = base64.b32decode(secret.upper() + "=" * (-len(secret) % 8))
    digest = hmac.new(key, int(time.time() // 30).to_bytes(8, "big"), hashlib.sha1).digest()
    offset = digest[-1] & 15
    return str((int.from_bytes(digest[offset:offset + 4], "big") & 0x7fffffff) % 1000000).zfill(6)


def smoke(ref, fixture, http=request, checks=None):
    base = f"https://{ref}.supabase.co"
    key = fixture["anon_key"]
    expected = fixture["expected"]
    if checks is None:
        checks = {}

    def api(method, path, body=None, token=None):
        return http(method, base + path, key, body, token)

    def check(label, passed):
        checks[label] = "passed" if passed else "failed"

    def sign_in(role):
        user = fixture[role]
        status, result = api("POST", "/auth/v1/token?grant_type=password",
                             {"email": user["email"], "password": user["password"]})
        if status != 200 or not isinstance(result, dict) or not uuid_equal(
                result.get("user", {}).get("id"), user["id"]):
            raise RuntimeError(f"{role} sign-in failed")
        return result["access_token"]

    player = sign_in("player")
    check("restored player sign-in", True)
    status, rows = api("GET", f"/rest/v1/signups?select=id,user_id,practice_id,status&id=eq.{expected['booking_id']}",
                       token=player)
    booking_ok = (status == 200 and isinstance(rows, list) and len(rows) == 1
                  and uuid_equal(rows[0].get("id"), expected["booking_id"])
                  and uuid_equal(rows[0].get("user_id"), fixture["player"]["id"])
                  and uuid_equal(rows[0].get("practice_id"), expected["practice_id"])
                  and rows[0].get("status") == "confirmed")
    check("restored booking", booking_ok)
    status, membership = api("POST", "/rest/v1/rpc/my_membership", {}, player)
    check("restored membership", status == 200 and isinstance(membership, dict)
          and membership.get("active") is True
          and uuid_equal(membership.get("plan_id"), expected["plan_id"]))
    check("restored unused pass", status == 200 and isinstance(membership, dict)
          and any(uuid_equal(c.get("id"), expected["credit_id"]) and c.get("left") == expected["credit_left"]
                  for c in membership.get("credits", [])))
    status, credit = api("POST", "/rest/v1/rpc/my_account_credit", {}, player)
    check("restored account credit", status == 200 and isinstance(credit, dict)
          and credit.get("balance") == expected["balance_cents"])
    roster = {"p_practices": [expected["practice_id"]]}
    status, result = api("POST", "/rest/v1/rpc/staff_roster", roster, player)
    check("player denied staff roster", roster_denied(status, result))
    status, rows = api("GET", "/rest/v1/profiles?select=id,role", token=player)
    check("player cannot read staff profile", status == 200 and isinstance(rows, list)
          and len(rows) == 1 and uuid_equal(rows[0].get("id"), fixture["player"]["id"])
          and rows[0].get("role") == "player")

    staff = sign_in("staff")
    status, result = api("POST", "/rest/v1/rpc/staff_roster", roster, staff)
    check("staff denied without MFA", roster_denied(status, result))
    status, user = api("GET", "/auth/v1/user", token=staff)
    factors = user.get("factors", []) if status == 200 and isinstance(user, dict) else []
    factors = [f for f in factors if f.get("factor_type") == "totp" and f.get("status") == "verified"]
    if len(factors) != 1:
        raise RuntimeError("expected exactly one verified staff MFA factor")
    factor = factors[0]["id"]
    canonical_uuid(factor)
    verified = None
    for _attempt in range(5):
        status, challenge = api("POST", f"/auth/v1/factors/{factor}/challenge", {}, staff)
        if status != 200 or not isinstance(challenge, dict) or not challenge.get("id"):
            raise RuntimeError("staff MFA challenge failed")
        status, result = api("POST", f"/auth/v1/factors/{factor}/verify",
                             {"challenge_id": challenge["id"], "code": totp(fixture["staff"]["totp_secret"])},
                             staff)
        if status == 200 and isinstance(result, dict) and result.get("access_token"):
            verified = result
            break
        if not mfa_ip_address_mismatch(status, result):
            raise RuntimeError("staff MFA verification failed")
    else:
        raise RuntimeError("staff MFA verification exhausted transient address mismatches")
    status, rows = api("POST", "/rest/v1/rpc/staff_roster", roster, verified["access_token"])
    check("staff access after MFA", status == 200 and isinstance(rows, list)
          and any(uuid_equal(row.get("user_id"), fixture["player"]["id"]) for row in rows))
    return checks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project_ref")
    parser.add_argument("fixture")
    parser.add_argument("--confirm-staging", required=True)
    args = parser.parse_args()
    started = time.monotonic()
    checks = {}
    try:
        # Reject malformed, missing, or production targets before contacting any API.
        guard(args.project_ref, args.confirm_staging, {"id": args.project_ref, "name": PROJECT_NAME})
        token = os.environ["SUPABASE_ACCESS_TOKEN"]
        status, project = request("GET", f"https://api.supabase.com/v1/projects/{args.project_ref}", token)
        if status != 200 or not isinstance(project, dict):
            raise ValueError("Could not verify the project with the Management API.")
        guard(args.project_ref, args.confirm_staging, project)
        fixture = load_fixture(args.fixture, args.project_ref)
        smoke(args.project_ref, fixture, checks=checks)
    except (ValueError, KeyError, OSError, RuntimeError, TypeError) as error:
        # No server response, credentials, fixture values, or exception details in the report.
        checks["smoke execution"] = "failed"
        print(f"Smoke stopped ({type(error).__name__}); see runbook prerequisites.", file=sys.stderr)
    print(json.dumps({"phase": "hosted API smoke", "elapsed_seconds": round(time.monotonic() - started, 1),
                      "checks": checks}, indent=2))
    return int(any(value != "passed" for value in checks.values()) or not checks)


if __name__ == "__main__":
    sys.exit(main())
