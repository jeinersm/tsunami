#!/usr/bin/env python3
"""Live permission check: what each kind of account can read and do through the API on the REAL project, the way
someone poking at it directly would (no site involved). Uses the throwaway accounts from accounts.py.

  SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py setup <ref> /tmp/live.json
  SUPABASE_ACCESS_TOKEN=... python3 tests/live/roles_live.py /tmp/live.json <ref>
  SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py cleanup <ref>

It adds a test practice (tsunami-e2e-roles), signs the test player up for it, gives them a medical note, a practice
cohort and a $15 probe payment row (no Stripe charge), then checks, for a signed-out visitor, the player, an
attendance-only coach (with and without two-step sign-in) and an admin:
  * every table and view: who can read which rows, and that the teammates' roster has no private columns;
  * the staff and coach database functions: who may call them;
  * the admin-only server functions (refunds, charging a saved card, cancelling a practice, discount sync).
Cleanup removes everything it added. Nothing here touches Stripe.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import accounts as A  # noqa: E402  (call, totp, sql, TOKEN)

live = json.load(open(sys.argv[1]))
REF = sys.argv[2]
BASE = f"https://{REF}.supabase.co"
ANON = next(k["api_key"] for k in A.call("GET", f"https://api.supabase.com/v1/projects/{REF}/api-keys", A.TOKEN) if k["name"] == "anon")
failures = 0


def ok(cond, label):
    global failures
    print(("PASS  " if cond else "FAIL  ") + label)
    if not cond:
        failures += 1


def req(method, path, token=None, body=None):
    """(status, data) for one request to the project, never exiting on an HTTP error."""
    r = urllib.request.Request(BASE + path, method=method, data=None if body is None else json.dumps(body).encode())
    r.add_header("apikey", ANON)
    r.add_header("Authorization", f"Bearer {token or ANON}")
    r.add_header("User-Agent", "tsunami-live-test")
    if body is not None:
        r.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(r) as resp:
            raw = resp.read()
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"message": raw[:200].decode(errors="replace")}


def one(query):
    rows = A.sql(REF, query)
    return rows[0] if rows else {}


def sign_in(who):
    status, data = req("POST", "/auth/v1/token?grant_type=password", body={"email": who["email"], "password": who["password"]})
    assert status == 200, f"sign-in failed: HTTP {status}"
    return data["access_token"]


def two_step(who, token):
    """The aal2 token: answer the authenticator challenge. Supabase refuses the code when the challenge and the
    verify reach it from different internet addresses, which this machine's can, so try again a few times."""
    _, user = req("GET", "/auth/v1/user", token)
    factor = next(f for f in user.get("factors") or [] if f.get("factor_type") == "totp" and f.get("status") == "verified")
    for attempt in range(20):
        _, ch = req("POST", f"/auth/v1/factors/{factor['id']}/challenge", token, {})
        status, data = req("POST", f"/auth/v1/factors/{factor['id']}/verify", token, {"challenge_id": ch["id"], "code": A.totp(who["totp_secret"])})
        if status == 200:
            return data["access_token"]
        if (data or {}).get("error_code") != "mfa_ip_address_mismatch":
            sys.exit(f"two-step sign-in refused: {(data or {}).get('error_code')}")
        time.sleep(1)
    sys.exit("two-step sign-in kept failing")


def rows(token, rel):
    """Rows a request can read from a table or view (none if it may not read it at all)."""
    status, data = req("GET", f"/rest/v1/{rel}?select=*&limit=200", token)
    return data if status == 200 and isinstance(data, list) else []


def rpc(token, fn, args):
    return req("POST", f"/rest/v1/rpc/{fn}", token, args)


def refused(result):
    status, _ = result
    return status >= 400


player, staff, admin, other = live["player"], live["staff"], live["coach"], live["leaver"]
P, S, AD = player["id"], staff["id"], admin["id"]

# ---- test data -----------------------------------------------------------------------------------------------------
PR = one("insert into public.practices (name, title, address, starts_at, ends_at, opens_at, fee_cents, field_cap, goalie_cap, cancel_by, full_refund_by) "
         "values ('tsunami-e2e-roles', 'Martin Luther King Jr. Pool', '', now() + interval '2 days', now() + interval '2 days 2 hours', "
         "now() - interval '1 hour', 1500, 20, 2, now() + interval '2 days' - interval '2 hours', now() + interval '2 days' - interval '2 hours') returning id")["id"]
SU = one(f"insert into public.signups (practice_id, user_id, role, status, paid_via, amount_cents) values ('{PR}', '{P}', 'field', 'confirmed', 'manual', 1500) returning id")["id"]
A.sql(REF, f"update public.profiles set medical_notes = 'E2E probe: inhaler in bag' where id = '{P}'")
PAY = one(f"insert into public.payments (user_id, signup_id, kind, description, amount_cents) values ('{P}', '{SU}', 'drop_in', 'E2E permission probe (no Stripe charge)', 1500) returning id")["id"]
A.sql(REF, f"insert into public.player_cohorts (user_id, cohort) values ('{P}', 'B') on conflict (user_id) do update set cohort = 'B'")
rels = [r["table_name"] for r in A.sql(REF, "select table_name from information_schema.tables where table_schema = 'public' order by 1")]
PRIVATE = {"phone", "email", "birthday", "medical_notes", "emergency_name", "emergency_phone", "emergency_relationship",
           "address_line1", "postcode", "usaw_number", "gender", "pronouns", "stripe_customer_id"}

try:
    # ---- signed out -------------------------------------------------------------------------------------------------
    readable = [r for r in rels if rows(None, r)]
    ok(not readable, f"signed out: none of the {len(rels)} tables and views return any rows" + (f" (readable: {readable})" if readable else ""))
    ok(refused(rpc(None, "staff_roster", {"p_practices": [PR]})) and refused(rpc(None, "staff_checkin_code", {"p_practice": PR})),
       "signed out: the staff functions refuse")

    # ---- player -------------------------------------------------------------------------------------------------------
    pt = sign_in(player)
    mine = lambda rel, col="user_id": all(r.get(col) == P for r in rows(pt, rel))  # noqa: E731
    ok(len(rows(pt, "profiles")) == 1 and rows(pt, "profiles")[0]["id"] == P, "player: reads only their own profile")
    ok(all(mine(r) for r in ("signups", "payments", "memberships", "credits", "agreement_acceptances", "payment_list")),
       "player: signups, payments, memberships, credits and agreements are only their own")
    ok(any(r["id"] == PAY for r in rows(pt, "payments")), "player: sees their own payment")
    hidden = [r for r in ("activity_log", "email_outbox", "money_checks", "money_check_reviewed", "payment_failures", "discount_codes",
                          "discount_uses", "discount_code_tries", "checkin_codes", "player_cohorts") if rows(pt, r)]
    ok(not hidden, "player: can't read the activity log, emails, money checks, discount codes, check-in codes or cohorts" + (f" (read: {hidden})" if hidden else ""))
    roster = [r for r in rows(pt, "practice_roster") if r.get("practice_id") == PR]
    ok(roster and not (PRIVATE & set(roster[0])), "player: the teammates' roster shows names only, no private details")
    calls = {"staff_roster": {"p_practices": [PR]}, "staff_checkin_code": {"p_practice": PR}, "staff_find_players": {"p_query": "Te"},
             "staff_check_in": {"p_signup": SU, "p_here": True}, "coach_mark_paid": {"p_signup": SU},
             "coach_set_role": {"p_email": player["email"], "p_role": "admin"}}
    allowed = [f for f, a in calls.items() if not refused(rpc(pt, f, a))]
    ok(not allowed, "player: every staff and coach function refuses" + (f" (allowed: {allowed})" if allowed else ""))
    ok(one(f"select role from public.profiles where id = '{P}'")["role"] == "player" and one(f"select checked_in_at from public.signups where id = '{SU}'")["checked_in_at"] is None,
       "player: ...and nothing changed")

    # ---- attendance-only coach --------------------------------------------------------------------------------------
    s1 = sign_in(staff)
    ok(refused(rpc(s1, "staff_roster", {"p_practices": [PR]})), "coach without two-step sign-in: the roster refuses")
    st = two_step(staff, s1)
    status, roster = rpc(st, "staff_roster", {"p_practices": [PR]})
    me = [r for r in (roster or []) if r.get("user_id") == P] if status == 200 else []
    ok(me and me[0].get("medical_notes") == "E2E probe: inhaler in bag" and me[0].get("emergency_phone"),
       "coach: the roster has what matters at the pool (medical note, emergency contact)")
    ok(len(rows(st, "profiles")) == 1 and all(r.get("user_id") == S for r in rows(st, "signups")),
       "coach: can't read other people's profiles or signups directly")
    leaked = [r for r in ("payments", "payment_list", "memberships", "credits", "activity_log", "email_outbox", "money_checks",
                          "discount_codes", "player_cohorts") if any(x.get("user_id") != S for x in rows(st, r))]
    ok(not leaked, "coach: no one else's payments, memberships, credits, activity log, emails, money checks, codes or cohorts" + (f" (read: {leaked})" if leaked else ""))
    status, code = rpc(st, "staff_checkin_code", {"p_practice": PR})
    ok(status == 200, "coach: can ask for the practice's check-in code")
    ok(refused(rpc(st, "staff_check_in", {"p_signup": SU, "p_here": True})), "coach: check-in is refused two days before the practice")
    A.sql(REF, f"update public.practices set starts_at = now() + interval '20 minutes', ends_at = now() + interval '2 hours 20 minutes', "
               f"cancel_by = now(), full_refund_by = now() where id = '{PR}'")
    status, _ = rpc(st, "staff_check_in", {"p_signup": SU, "p_here": True})
    ok(status == 200 and one(f"select checked_in_at is not null as y from public.signups where id = '{SU}'")["y"],
       "coach: ...and works once check-in opens (30 minutes before the start)")
    rpc(st, "staff_check_in", {"p_signup": SU, "p_here": False})
    admin_only = {"coach_mark_paid": {"p_signup": SU}, "coach_set_role": {"p_email": staff["email"], "p_role": "admin"},
                  "coach_waive_owed": {"p_signup": SU}}
    allowed = [f for f, a in admin_only.items() if not refused(rpc(st, f, a))]
    ok(not allowed, "coach: marking paid, waiving and changing roles refuse" + (f" (allowed: {allowed})" if allowed else ""))
    ok(one(f"select role from public.profiles where id = '{S}'")["role"] == "coach", "coach: ...and they are still a coach")
    fns = {"refund-payment": {"payment_id": PAY, "amount_cents": 1500, "request_id": "e2e-roles"}, "charge-saved-card": {"signup_id": SU},
           "cancel-practice": {"practice_id": PR}, "discount-sync": {}}
    allowed = [f for f, b in fns.items() if req("POST", f"/functions/v1/{f}", st, b)[0] < 400]
    ok(not allowed, "coach: the admin server functions (refund, charge a saved card, cancel a practice, discount sync) refuse" + (f" (allowed: {allowed})" if allowed else ""))
    ok(not one(f"select cancelled from public.practices where id = '{PR}'")["cancelled"]
       and one(f"select count(*)::int as n from public.payments where refund_for = '{PAY}'")["n"] == 0, "coach: ...and nothing was cancelled or refunded")

    # ---- admin --------------------------------------------------------------------------------------------------------
    a1 = sign_in(admin)
    ok(not any(r.get("user_id") == P for r in rows(a1, "payments")), "admin without two-step sign-in: no one else's payments")
    at = two_step(admin, a1)
    ok(any(r["id"] == PAY for r in rows(at, "payments")), "admin: sees the player's payment")
    ok(any(r.get("user_id") == P and r.get("cohort") == "B" for r in rows(at, "player_cohorts")), "admin: sees practice cohorts")
    ok(rpc(at, "staff_roster", {"p_practices": [PR]})[0] == 200, "admin: gets the roster")

    # ---- a player waiting for approval (20270107300000_approval_door.sql): PostgREST refuses before the page's own query
    # Only while the switch is already on: turning it on here would hold up everyone else with a new account.
    if one("select public.feature_enabled('waitlist_intake') as f")["f"]:
        A.sql(REF, f"update public.profiles set approved_for = 'removed' where id = '{P}'")
        try:
            status, _ = req("GET", "/rest/v1/practices?select=id&limit=1", pt)
            # An error, not the practices that go with the profile: my_profile has to stay plain JSON.
            around, _ = req("POST", "/rest/v1/rpc/my_profile?select=id,signups(*,practices(*))", pt, {})
            ok(status == 403 and around >= 400 and rpc(pt, "my_door", {}) == (200, "waiting"),
               "player waiting for approval: the API refuses the practices, also by way of the profile")
        finally:
            A.sql(REF, f"update public.profiles set approved_for = 'practice' where id = '{P}'")
    else:
        print("SKIP  player waiting for approval: Approve new players is off on this project")
finally:
    A.sql(REF, f"delete from public.player_cohorts where user_id = '{P}'; delete from public.payments where id = '{PAY}'; "
               f"update public.profiles set medical_notes = '' where id = '{P}'; delete from public.signups where id = '{SU}'; "
               f"delete from public.practices where id = '{PR}'")

print("ALL ROLE CHECKS PASSED" if not failures else f"{failures} ROLE CHECK(S) FAILED")
sys.exit(1 if failures else 0)
