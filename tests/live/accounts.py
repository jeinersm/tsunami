#!/usr/bin/env python3
"""Throwaway test accounts on the real Supabase project, for tests/live/site_live.cjs.

  SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py setup   <ref> <out.json>
  SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py cleanup <ref>

setup creates a confirmed player, a confirmed admin ("coach" in out.json) and an attendance-only coach ("staff") with two-step sign-in (emails tsunami-e2e-*@example.com, which never
receive mail) with every profile field filled in and confirmed, accepts the current required agreements
for both, and writes their emails, random passwords and the next two open practices to out.json. Before
the player's account exists it adds a made-up TeamUp person with the same email and one past session,
so the live check can see the account connected to that history automatically. cleanup deletes every
tsunami-e2e-* account (their payment and agreement records first, which the database keeps otherwise;
profiles, signups and memberships go with the account, on delete cascade), any tsunami-e2e event, and
the made-up TeamUp rows.

The service-role key is read from the Management API at run time and never printed or saved.
"""
import base64
import datetime
import hashlib
import hmac
import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

TOKEN = os.environ["SUPABASE_ACCESS_TOKEN"]
PREFIX = "tsunami-e2e-"


def call(method, url, key, body=None, bearer=None, allow=()):
    """One API request. With allow, an error whose code is listed comes back as (status, body), and so does success."""
    req = urllib.request.Request(url, method=method, data=None if body is None else json.dumps(body).encode())
    req.add_header("Authorization", f"Bearer {bearer or key}")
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
            data = json.loads(raw) if raw else None
            return (r.status, data) if allow else data
    except urllib.error.HTTPError as e:
        if allow:
            raw = e.read()
            try:
                data = json.loads(raw)
            except ValueError:
                data = {}
            if isinstance(data, dict) and (data.get("error_code") or data.get("code")) in allow:
                return e.code, data
            sys.exit(f"{method} {url.split('?')[0]} failed: HTTP {e.code} {raw[:300]!r}")
        sys.exit(f"{method} {url.split('?')[0]} failed: HTTP {e.code} {e.read()[:300]!r}")


def totp(secret, at=None):
    """Six-digit authenticator code (RFC 6238, SHA-1, 30 s), the same as tests/live/totp.cjs."""
    key = base64.b32decode(secret.upper() + "=" * (-len(secret) % 8))
    mac = hmac.new(key, int((at if at is not None else time.time()) // 30).to_bytes(8, "big"), hashlib.sha1).digest()
    o = mac[-1] & 0x0F
    return str((int.from_bytes(mac[o:o + 4], "big") & 0x7FFFFFFF) % 1_000_000).zfill(6)


def sql(ref, query):
    """Run SQL through the Management API (for the teamup schema, which the REST API does not serve)."""
    return call("POST", f"https://api.supabase.com/v1/projects/{ref}/database/query", TOKEN, {"query": query})


DETAILS = {
    "phone": "4155550100", "birthday": "1990-01-01", "gender": "Non-binary", "pronouns": "they/them",
    "address_line1": "1 Test St", "address_line2": "", "city": "San Francisco", "region": "CA", "postcode": "94110",
    "country": "United States", "emergency_name": "Sam Test", "emergency_relationship": "Chosen family",
    "emergency_phone": "4155550111", "usaw_number": "123456", "usaw_expires": "2099-12-31",
    "medical_notes": "",
}


def main():
    action, ref = sys.argv[1], sys.argv[2]
    if action not in {"setup", "setup-teamup", "cleanup"}:
        sys.exit("Expected setup, setup-teamup, or cleanup.")
    if action == "setup-teamup":
        from teamup_volume import require_empty_project, staging_url

        base = staging_url(ref)
        require_empty_project(ref)
    else:
        base = f"https://{ref}.supabase.co"
    keys = call("GET", f"https://api.supabase.com/v1/projects/{ref}/api-keys", TOKEN)
    service = next(k["api_key"] for k in keys if k["name"] == "service_role")

    if action != "setup-teamup":
        # These records deliberately prevent deleting signups while a Stripe charge is unresolved.
        sql(ref, f"""do $fixture_cleanup$
        begin
          if to_regclass('public.coach_charge_attempts') is null then return; end if;
          if exists (
            select 1 from public.coach_charge_attempts a join public.signups s on s.id = a.signup_id
            left join auth.users player on player.id = s.user_id
            left join auth.users staff on staff.id = a.actor
            where (player.email like '{PREFIX}%' or staff.email like '{PREFIX}%')
              and (a.state = 'pending' or coalesce(player.email, '') not like '{PREFIX}%')
          ) then
            raise exception 'Reconcile fixture saved-card charge attempts in Stripe before cleanup.';
          end if;
          delete from public.coach_charge_attempts a using public.signups s, auth.users u
          where a.signup_id = s.id and s.user_id = u.id and u.email like '{PREFIX}%'
            and a.state in ('failed', 'completed');
        end
        $fixture_cleanup$;""")
        # Their Stripe test charges stay in Stripe after the accounts go, so tell the nightly money check they were
        # looked at; otherwise coaches would see them as "Stripe took $15 ... but the app has no record of it".
        sql(ref, f"insert into public.money_check_reviewed (stripe_id, note) select distinct x, 'Test-mode payment from an automated "
                 f"live check; the test account was deleted afterwards.' from public.payments p join auth.users u on u.id = p.user_id "
                 f"cross join lateral (values (p.stripe_id), (p.payment_intent)) v(x) where u.email like '{PREFIX}%' and x is not null "
                 f"on conflict (stripe_id) do nothing; "
                 f"insert into public.money_check_reviewed (stripe_id, note) select distinct s.stripe_payment_intent, 'Test-mode payment from an "
                 f"automated live check; the test account was deleted afterwards.' from public.signups s join auth.users u on u.id = s.user_id "
                 f"where u.email like '{PREFIX}%' and s.stripe_payment_intent is not null on conflict (stripe_id) do nothing;")
        users = call("GET", f"{base}/auth/v1/admin/users?per_page=1000", service)["users"]
        for u in users:
            if (u.get("email") or "").startswith(PREFIX):
                # Migration 017 keeps payment and agreement records when an account is deleted. These are throwaway test
                # accounts, so their records go first.
                for table in ("payments", "agreement_acceptances"):
                    call("DELETE", f"{base}/rest/v1/{table}?user_id=eq.{u['id']}", service)
                call("DELETE", f"{base}/auth/v1/admin/users/{u['id']}", service)
                print("deleted test account", u["email"])
        # Events and practice copies the live checks added (nobody else signs up for them, so they can be deleted).
        for pr in call("GET", f"{base}/rest/v1/practices?select=id,name&name=like.{PREFIX}*", service):
            call("DELETE", f"{base}/rest/v1/signups?practice_id=eq.{pr['id']}", service)
            call("DELETE", f"{base}/rest/v1/practices?id=eq.{pr['id']}", service)
            print("deleted test event", pr["name"])
        sql(ref, f"delete from teamup.attendances where email like '{PREFIX}%'; delete from teamup.customers where email like '{PREFIX}%';")
        # Discount codes the live check made (E2E-...).
        sql(ref, "delete from public.discount_codes where code like 'E2E-%';")
        if action == "cleanup":
            return

    out = {"url": base}
    # "leaver" closes their own account in site_live.cjs, through the real close-account function. stripe_live.cjs
    # uses the same account as a second player who pays (steps M and N), after Pat has bought memberships.
    # "staff" is a coach at the attendance-only level (024), for tests/live/roles_live.py and staff_live.cjs.
    roles = (("coach", "Casey", "admin"),) if action == "setup-teamup" else (
        ("player", "Pat", "player"), ("coach", "Casey", "admin"), ("leaver", "Lee", "player"), ("staff", "Cora", "coach"),
    )
    for who, first, role in roles:
        email = f"{PREFIX}{who}-{secrets.token_hex(3)}@example.com"
        password = secrets.token_urlsafe(18)
        if who == "player":   # made-up TeamUp history with the same email, connected automatically on sign-up
            sql(ref, f"insert into teamup.customers (email, name, in_customer_list) values ('{email}', 'Pat Test', true); "
                     f"insert into teamup.attendances (email, customer_name, starts_at, class_type, venue, booking_method, status) "
                     f"values ('{email}', 'Pat Test', now() - interval '60 days', 'Water Polo Practice', 'MLK Pool', 'Drop in', 'attended');")
        u = call("POST", f"{base}/auth/v1/admin/users", service, {
            "email": email, "password": password, "email_confirm": True,
            "user_metadata": {"first_name": first, "last_name": "Test", "full_name": f"{first} Test"},
        })
        rows = call("PATCH", f"{base}/rest/v1/profiles?id=eq.{u['id']}", service,
                    {"code_of_conduct_at": "2026-01-01T00:00:00Z", "role": role, "approved_for": "practice", "first_name": first, "last_name": "Test",
                     **DETAILS, "profile_confirmed_at": datetime.datetime.now(datetime.timezone.utc).isoformat()})
        assert rows and rows[0]["role"] == role, "profile row was not created by the auth trigger"
        have = {x["agreement_id"] for x in call("GET", f"{base}/rest/v1/agreement_acceptances?select=agreement_id&user_id=eq.{u['id']}", service)}
        for a in call("GET", f"{base}/rest/v1/current_agreements?select=id,kind&kind=neq.privacy", service):
            if a["id"] not in have:
                call("POST", f"{base}/rest/v1/agreement_acceptances", service, {"user_id": u["id"], "agreement_id": a["id"]})
        out[who] = {"id": u["id"], "email": email, "password": password}
        if role in ("coach", "admin"):
            # Staff need two-step sign-in (migration 017): enroll an authenticator for the test coach and keep its
            # secret in out.json so the live tests can type the current code (tests/live/totp.cjs).
            anon = next(k["api_key"] for k in keys if k["name"] == "anon")
            at = call("POST", f"{base}/auth/v1/token?grant_type=password", anon, {"email": email, "password": password})["access_token"]
            factor = call("POST", f"{base}/auth/v1/factors", anon, {"factor_type": "totp", "friendly_name": "e2e"}, bearer=at)
            # Supabase refuses the code when the challenge and the verify come from different internet addresses,
            # and this test machine's address can change between requests: ask for a new challenge and try again.
            for attempt in range(1, 6):
                challenge = call("POST", f"{base}/auth/v1/factors/{factor['id']}/challenge", anon, {}, bearer=at)
                status, body = call("POST", f"{base}/auth/v1/factors/{factor['id']}/verify", anon,
                                    {"challenge_id": challenge["id"], "code": totp(factor["totp"]["secret"])}, bearer=at,
                                    allow=("mfa_ip_address_mismatch",))
                if status < 300:
                    break
                assert attempt < 5, "two-step set-up kept failing: the internet address changed on every try"
                time.sleep(2)
            out[who]["totp_secret"] = factor["totp"]["secret"]
        print("created test", who, email)

    if action == "setup":
        # The two practices the live checks sign up for. They must start more than 26 hours from now: the payment check
        # cancels one expecting a full refund, which only applies that far ahead, and a practice starting during the run
        # turns that into a late cancel (this failed once, on a run that began 20 minutes before a real practice).
        now = datetime.datetime.now(datetime.timezone.utc)
        later = (now + datetime.timedelta(hours=26)).isoformat()
        practices = call("GET", f"{base}/rest/v1/practices?select=id,starts_at&cancelled=eq.false&kind=eq.practice"
                         f"&eligibility=eq.everyone&opens_at=lte.{urllib.parse.quote(now.isoformat())}"
                         f"&starts_at=gt.{urllib.parse.quote(later)}&order=starts_at&limit=2", service)
        if len(practices) < 2:
            # Not two real ones (the evening before a practice, or a holiday week): copy the next real practice's pool,
            # price, caps, refund rules and time of day onto the first free days more than 26 hours away (a pool has one
            # practice per start time), open now. They are named tsunami-e2e-copy-*, so cleanup removes them.
            made = sql(ref, f"""
                with t as (select * from public.practices where kind = 'practice' and not cancelled and starts_at > now()
                             and coalesce(eligibility, 'everyone') = 'everyone' order by starts_at limit 1),
                     k as (select greatest(1, ceil(extract(epoch from (now() + interval '26 hours' - t.starts_at)) / 86400))::int k0 from t)
                insert into public.practices (name, title, address, starts_at, ends_at, field_cap, goalie_cap, fee_cents, opens_at,
                    cancel_by, note, kind, full_refund_by, late_refund_pct, refund_policy, eligibility, eligible_tiers, opens_by_tier)
                select '{PREFIX}copy-' || i, t.title, t.address, t.starts_at + d, t.ends_at + d, t.field_cap, t.goalie_cap, t.fee_cents,
                    now() - interval '1 hour', t.cancel_by + d, '', t.kind, t.full_refund_by + d, t.late_refund_pct, t.refund_policy,
                    t.eligibility, t.eligible_tiers, t.opens_by_tier
                from t, k, lateral (select i, make_interval(days => k.k0 + i) d from generate_series(0, 27) i
                    where not exists (select 1 from public.practices o where o.kind = 'practice' and not o.cancelled
                      and o.title = t.title and o.starts_at = t.starts_at + make_interval(days => k.k0 + i)) order by i limit 2) x
                returning id, starts_at""")
            assert len(made) == 2, "could not copy a practice for the live checks"
            practices = sorted(made, key=lambda r: r["starts_at"])
            print("copied the next practice twice, more than 26 hours ahead, for the live checks")
        out["practices"] = [p["id"] for p in practices]
    fd = os.open(sys.argv[3], os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        os.fchmod(f.fileno(), 0o600)
        json.dump(out, f)


if __name__ == "__main__":
    main()
