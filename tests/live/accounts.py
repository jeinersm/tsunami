#!/usr/bin/env python3
"""Throwaway test accounts on the real Supabase project, for tests/live/site_live.cjs.

  SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py setup   <ref> <out.json>
  SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py cleanup <ref>

setup creates a confirmed player and a confirmed coach (emails tsunami-e2e-*@example.com, which never
receive mail), accepts the code of conduct for both, and writes their emails, random passwords and the
next two open practices to out.json. cleanup deletes every tsunami-e2e-* account (their profiles,
signups, payments and memberships go with them, on delete cascade) and any tsunami-e2e event.

The service-role key is read from the Management API at run time and never printed or saved.
"""
import datetime
import json
import os
import secrets
import sys
import urllib.error
import urllib.parse
import urllib.request

TOKEN = os.environ["SUPABASE_ACCESS_TOKEN"]
PREFIX = "tsunami-e2e-"


def call(method, url, key, body=None):
    req = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode())
    req.add_header("Authorization", f"Bearer {key}")
    req.add_header("User-Agent", "tsunami-live-test")
    if "supabase.co" in url:
        req.add_header("apikey", key)
    if body is not None:
        req.add_header("Content-Type", "application/json")
    if method in ("PATCH", "POST") and "/rest/v1/" in url:
        req.add_header("Prefer", "return=representation")
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {url.split('?')[0]} failed: HTTP {e.code} {e.read()[:300]!r}")


def main():
    action, ref = sys.argv[1], sys.argv[2]
    base = f"https://{ref}.supabase.co"
    keys = call("GET", f"https://api.supabase.com/v1/projects/{ref}/api-keys", TOKEN)
    service = next(k["api_key"] for k in keys if k["name"] == "service_role")

    users = call("GET", f"{base}/auth/v1/admin/users?per_page=1000", service)["users"]
    for u in users:
        if (u.get("email") or "").startswith(PREFIX):
            call("DELETE", f"{base}/auth/v1/admin/users/{u['id']}", service)
            print("deleted test account", u["email"])
    # Events the live check added (nobody else signs up for them, so they can be deleted).
    for pr in call("GET", f"{base}/rest/v1/practices?select=id,name&name=like.{PREFIX}*", service):
        call("DELETE", f"{base}/rest/v1/signups?practice_id=eq.{pr['id']}", service)
        call("DELETE", f"{base}/rest/v1/practices?id=eq.{pr['id']}", service)
        print("deleted test event", pr["name"])
    if action == "cleanup":
        return

    out = {"url": base}
    for who, first, role in (("player", "Pat", "player"), ("coach", "Casey", "coach")):
        email = f"{PREFIX}{who}-{secrets.token_hex(3)}@example.com"
        password = secrets.token_urlsafe(18)
        u = call("POST", f"{base}/auth/v1/admin/users", service, {
            "email": email, "password": password, "email_confirm": True,
            "user_metadata": {"first_name": first, "last_name": "Test", "full_name": f"{first} Test"},
        })
        rows = call("PATCH", f"{base}/rest/v1/profiles?id=eq.{u['id']}", service,
                    {"code_of_conduct_at": "2026-01-01T00:00:00Z", "role": role})
        assert rows and rows[0]["role"] == role, "profile row was not created by the auth trigger"
        out[who] = {"id": u["id"], "email": email, "password": password}
        print("created test", who, email)

    now = datetime.datetime.now(datetime.timezone.utc).isoformat()
    practices = call("GET", f"{base}/rest/v1/practices?select=id,starts_at&cancelled=eq.false"
                     f"&opens_at=lte.{urllib.parse.quote(now)}&starts_at=gt.{urllib.parse.quote(now)}&order=starts_at&limit=2", service)
    assert len(practices) == 2, "need two practices open for signup"
    out["practices"] = [p["id"] for p in practices]
    with open(sys.argv[3], "w") as f:
        json.dump(out, f)
    os.chmod(sys.argv[3], 0o600)


if __name__ == "__main__":
    main()
