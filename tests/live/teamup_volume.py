"""Rehearse the staged TeamUp import at club volume on an empty, disposable Supabase project.

  SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py setup-teamup <staging-ref> <credentials.json>
  SUPABASE_ACCESS_TOKEN=... python3 tests/live/teamup_volume.py <credentials.json> <staging-ref> \\
      --confirm-disposable-project <staging-ref>
  SUPABASE_ACCESS_TOKEN=... python3 tests/live/accounts.py cleanup <staging-ref>
"""
import argparse
import datetime
import json
import os
import random
import re
import subprocess
import sys
import time
import urllib.request
from uuid import UUID, uuid4

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
CHUNK = 500
CHUNK_LIMIT_S = 4.0
PUBLISH_LIMIT_S = 180.0
PRODUCTION_REF = "vpmfdpfyziyjyicebbcc"
REPORT_TABLES = ("customers", "memberships", "attendances", "invoices", "account_credits")
EMPTY_PROJECT_TABLES = (
    "teamup.customers", "teamup.memberships", "teamup.attendances", "teamup.invoices", "teamup.account_credits",
    "teamup.imports", "teamup.import_runs", "teamup.import_chunks", "teamup.aliases", "teamup.not_same",
    "teamup.dupe_hints", "teamup.closed_people", "public.signups", "public.memberships", "public.credits",
)

CUSTOMER = ["Customer", "Email", "USAWP #", "Gender", "Pronouns", "Address Line 1", "Address Line 2", "City", "Region",
            "Postcode", "Country", "Marketing Preference", "Phone", "Gender (binary)", "Date of birth",
            "Emergency Contact Name", "Emergency Contact Phone", "Emergency Contact Relationship"]


def sql(ref, query):
    staging_url(ref)
    out = subprocess.run([sys.executable, os.path.join(ROOT, "scripts/supabase_sql.py"), ref, "-c", query],
                         capture_output=True, text=True, check=True).stdout
    return json.loads(out)["rows"]


def supabase_api_url(ref, path):
    return f"{staging_url(ref)}/{path.lstrip('/')}"


def management_api_url(ref, path):
    staging_url(ref)
    return f"https://api.supabase.com/v1/projects/{ref}/{path.lstrip('/')}"


def post(url, body, headers):
    req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json", **headers})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read() or b"null")


def made_up(rng):
    today = datetime.date.today()
    people = []
    for i in range(479):
        email = "" if i < 50 else f"tu-volume-{i:03d}@example.invalid"   # 50 with no email, like the real export
        people.append({"name": f"Volume Person{i:03d}", "email": email if i % 41 else email.upper(),  # some uppercase
                       "birthday": str(datetime.date(1960 + i % 40, 1 + i % 12, 1 + i % 28)), "usaw": str(100000 + i) if i % 14 == 0 else ""})
    with_email = [p for p in people if p["email"]]

    def cust(p):
        return {"Customer": p["name"], "Email": p["email"], "USAWP #": p["usaw"], "Gender": rng.choice(["Man", "Woman", "Non-binary/non-conforming", "Prefer not to answer"]),
                "Pronouns": rng.choice(["", "she/her", "he/him", "they/them"]), "Address Line 1": "1 Test St", "Address Line 2": "", "City": "San Francisco",
                "Region": "CA", "Postcode": "94124", "Country": "United States", "Marketing Preference": "", "Phone": "4155550100", "Gender (binary)": "",
                "Date of birth": p["birthday"], "Emergency Contact Name": "Pat Test", "Emergency Contact Phone": "4155550101", "Emergency Contact Relationship": "Friend"}

    customer_list = []
    for p in people:
        c = cust(p)
        customer_list.append({"Full Name": p["name"], "Email": p["email"], "USAWP #": p["usaw"], "Gender": "", "Pronouns": c["Pronouns"], "Marketing Preference": "",
                              "Date of birth": p["birthday"], "Sign Up Date": "2022-01-01", "Date of Birth": p["birthday"], "Phone Number": "4155550100",
                              "Address Line 1": "1 Test St", "Address Line 2": "", "City": "San Francisco", "Region": "CA", "Postcode": "94124", "Country": "United States",
                              "Days until Birthday": "100", "Account Claimed": "No", "Registration Blocked": "No", "Failed Payments": "No", "Family Name": "",
                              "Family Role": "", "Family Managers": "", "Active Customer Memberships": "", "Total Spend": "$60.00", "Last Payment Amount": "$15.00",
                              "Last Broadcast At": "", "# Events with Registered or Attended Status": "10", "Next Registration - Starts At": "",
                              "Last Registration - Starts At": "2026-12-01T18:45:00-08:00", "Emergency Contact Name": "Pat Test",
                              "Emergency Contact Relationship": "Friend", "Emergency Contact Phone": "4155550101", "Lead Source": "", "Status": "converted",
                              "Customer Issues": ""})

    kinds = [("Monthly Membership - Recurring", "recurring plan", 10), ("Quarterly Membership - Recurring", "recurring plan", 10),
             ("Annual Membership - Bills Once", "prepaid", 13), ("2026 Beginner/Intermediate Bootcamp 4-Pack (Test)", "pack", 4),
             ("Complimentary Membership", "recurring plan", 2), ("Tsunami Member", "prepaid", 1), ("Tsunami Waitlist", "prepaid", 1)]
    memberships, k = [], 0
    for name, typ, n in kinds:
        for _ in range(n):
            p = with_email[k]; k += 1
            start = today - datetime.timedelta(days=rng.randint(10, 300))
            memberships.append({**cust(p), "Membership": name, "Type": typ, "Status": "active", "Start Date": str(start), "Renewal Date": "",
                                "Expiration Date": str(start + datetime.timedelta(days=365)) if typ == "prepaid" else "", "Processor": "Stripe",
                                "Other Active Memberships": ""})
    while len(memberships) < 261:   # old ones
        p = rng.choice(with_email)
        memberships.append({**cust(p), "Membership": "Monthly Membership - Recurring", "Type": "recurring plan", "Status": rng.choice(["cancelled", "completed", "upgraded"]),
                            "Start Date": "2023-03-01", "Renewal Date": "", "Expiration Date": "2023-09-01", "Processor": "Stripe", "Other Active Memberships": ""})

    attendances = []
    start = datetime.date(2021, 10, 1)
    days = (today + datetime.timedelta(days=14) - start).days
    for i in range(11980):
        p = rng.choice(with_email[:296])
        d = start + datetime.timedelta(days=rng.randint(0, days))
        future = d > today
        attendances.append({**cust(p), "Date": str(d), "Time": rng.choice(["6:45 p.m.", "7 p.m.", "9 a.m."]), "Class Type": "Water Polo Practice",
                            "Venue": rng.choice(["MLK Pool", "CCSF"]), "Instructors": "Coach", "Booking Method": rng.choice(["Membership", "Drop in", "Free"]),
                            "Membership": "", "Booking Source": "Web", "Status": "Registered" if future else rng.choice(["Attended", "Attended", "Registered", "Late Cancelled", "No show"])})

    invoices = []
    for i in range(5136):
        p = rng.choice(with_email[:296])
        d = start + datetime.timedelta(days=rng.randint(0, (today - start).days))
        refunded = i % 18 == 0
        invoices.append({"Status": "Failed" if i % 86 == 0 else "Paid", "Invoice date": str(d), "Total": "$15.00", "Payment date": f"{d}T19:00:00-08:00",
                         "Customer": p["name"], "Email": p["email"], "Customer Membership": "", "Description": "Class Registration: Water Polo Practice (MLK Pool)",
                         "Processor": "Stripe", "Payout status": "paid", "Payout processor id": "po_x", "Payout date": str(d), "Discount": "", "Discount code": "",
                         "Subtotal": "$15.00", "Taxes": "$0.00", "Discounts": "$0.00", "Adjustments": "$0.00", "Credit": "$0.00", "Expected payments": "$15.00",
                         "Refunds": "$15.00" if refunded else "$0.00", "Refund Date": f"{d}T20:00:00-08:00" if refunded else ""})

    credits = [{"Customer": p["name"], "Email": p["email"], "Created": "2024-05-01", "Amount": "$15.00", "Balance": "$15.00" if i < 2 else "$0.00", "Memo": "Refund as credit"}
               for i, p in enumerate(rng.sample(with_email, 61))]
    emails = [{"Name": p["name"], "Email": f"tu-volume-found-{i:02d}@example.invalid"} for i, p in enumerate(people[:40])]
    return [("customer_list", customer_list), ("memberships", memberships), ("attendances", attendances),
            ("invoices", invoices), ("account_credits", credits), ("emails", emails)]


def staging_url(ref):
    if not re.fullmatch(r"[a-z0-9]{20}", ref):
        raise ValueError("Pass a Supabase project reference.")
    if ref == PRODUCTION_REF:
        raise ValueError("Use a disposable staging project. The configured site project is protected.")
    return f"https://{ref}.supabase.co"


def require_empty_project(ref):
    staging_url(ref)
    counts = sql(ref, "select " + ", ".join(
        f"(select count(*) from {table})::int as {table.replace('.', '_')}" for table in EMPTY_PROJECT_TABLES
    ))[0]
    if any(counts.values()):
        raise RuntimeError(f"TeamUp rehearsal requires a disposable project with empty import targets ({counts}).")


def validate_saved_credentials(live, ref):
    expected_url = staging_url(ref)
    if not isinstance(live, dict) or live.get("url") != expected_url:
        raise ValueError(f"Saved credentials must be from the disposable project {expected_url}.")
    coach = live.get("coach")
    if not isinstance(coach, dict) or not isinstance(coach.get("email"), str) \
            or not coach["email"].startswith("tsunami-e2e-"):
        raise ValueError("Use a coach fixture from tests/live/accounts.py.")
    if not all(isinstance(coach.get(key), str) and coach[key] for key in ("id", "password", "totp_secret")):
        raise ValueError("The saved disposable-project coach credentials are incomplete.")
    try:
        UUID(coach["id"])
    except ValueError as e:
        raise ValueError("The saved disposable-project coach ID is invalid.") from e
    return coach


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="Rehearse TeamUp import on a disposable Supabase project.")
    parser.add_argument("credentials", help="Saved fixture credentials from accounts.py setup-teamup.")
    parser.add_argument("project_ref", help="The disposable Supabase project reference.")
    parser.add_argument(
        "--confirm-disposable-project",
        required=True,
        metavar="PROJECT_REF",
        help="Explicitly confirm the exact disposable project reference being modified.",
    )
    args = parser.parse_args(argv)
    if args.confirm_disposable_project != args.project_ref:
        parser.error("--confirm-disposable-project must exactly match project_ref.")
    return args


def main():
    args = parse_args()
    ref = args.project_ref
    with open(args.credentials) as file:
        live = json.load(file)
    coach = validate_saved_credentials(live, ref)

    from accounts import TOKEN, call, totp

    keys = call("GET", management_api_url(ref, "api-keys"), TOKEN)
    anon = next(k["api_key"] for k in keys if k["name"] == "anon")
    coach_id = UUID(coach["id"])
    tok = post(supabase_api_url(ref, "auth/v1/token?grant_type=password"),
               {"email": coach["email"], "password": coach["password"]}, {"apikey": anon})["access_token"]
    hdr = {"apikey": anon, "Authorization": f"Bearer {tok}"}

    user = call("GET", supabase_api_url(ref, "auth/v1/user"), anon, bearer=tok)
    if UUID(user["id"]) != coach_id or (user.get("email") or "").casefold() != coach["email"].casefold():
        sys.exit("The coach fixture does not match the staging project.")
    factor = next(f for f in user.get("factors") or [] if f.get("factor_type") == "totp" and f.get("status") == "verified")
    factor_url = supabase_api_url(ref, f"auth/v1/factors/{factor['id']}")
    for _ in range(5):
        challenge = call("POST", f"{factor_url}/challenge", anon, {}, bearer=tok)
        status, verified = call("POST", f"{factor_url}/verify", anon,
                                {"challenge_id": challenge["id"], "code": totp(coach["totp_secret"])},
                                bearer=tok, allow=("mfa_ip_address_mismatch",))
        if status == 200:
            hdr["Authorization"] = f"Bearer {verified['access_token']}"
            break
    else:
        sys.exit("Could not complete two-step sign-in for the volume-test coach.")

    require_empty_project(ref)
    rpc_url = supabase_api_url(ref, "rest/v1/rpc/")
    slowest_chunk, publish_time, failures, run_id = 0.0, 0.0, 0, None
    file_prefix = "tsunami-volume-" + uuid4().hex + "-"
    try:
        reports = made_up(random.Random(7))
        manifest = [{"kind": kind, "file": f"{file_prefix}{kind}.csv", "columns": list(rows[0].keys()), "row_count": len(rows),
                     "chunk_count": (len(rows) + CHUNK - 1) // CHUNK} for kind, rows in reports]
        run_id = post(rpc_url + "coach_teamup_import_begin", {"p_files": manifest}, hdr)
        for kind, rows in reports:
            times = []
            for i in range(0, len(rows), CHUNK):
                t0 = time.time()
                try:
                    post(rpc_url + "coach_teamup_import_chunk", {
                        "p_run": run_id, "p_kind": kind, "p_chunk": i // CHUNK,
                        "p_rows": rows[i:i + CHUNK], "p_file": f"{file_prefix}{kind}.csv",
                    }, hdr)
                except urllib.error.HTTPError as e:
                    failures += 1
                    print(f"FAIL  {kind} rows {i}-{i + CHUNK}: HTTP {e.code} {e.read()[:200]!r}")
                    raise
                times.append(time.time() - t0)
            if times:
                slowest_chunk = max(slowest_chunk, *times)
            print(f"{kind:16s} {len(rows):6d} rows in {len(times):3d} requests: slowest {max(times, default=0.0):.2f}s, total {sum(times):.1f}s")
        t0 = time.time()
        try:
            queued = post(rpc_url + "coach_teamup_import_publish", {"p_run": run_id}, hdr)
            if queued.get("status") != "queued":
                raise RuntimeError(f"Unexpected publication response: {queued}")
            # The worker is invoked by pg_cron outside PostgREST's request timeout. Poll only its small status RPC.
            deadline = time.time() + 180
            while time.time() < deadline:
                time.sleep(2)
                r = post(rpc_url + "coach_teamup_import_status", {"p_run": run_id}, hdr)
                if r.get("status") == "published":
                    break
                if r.get("worker_stalled"):
                    raise RuntimeError("The staging publication worker is stalled.")
                if r.get("status") == "failed":
                    raise RuntimeError(f"Atomic publication failed: {r.get('failure')}")
            else:
                raise TimeoutError("The TeamUp publication worker did not finish within three minutes.")
            publish_time = time.time() - t0
            print(f"Atomic background publication: {publish_time:.2f}s -> {json.dumps(r)[:300]}")
        except urllib.error.HTTPError as e:
            failures += 1
            print(f"FAIL  Finish import: HTTP {e.code} after {time.time() - t0:.1f}s {e.read()[:300]!r}")
            raise
        counts = sql(ref, "select (select count(*) from teamup.customers)::int customers, (select count(*) from teamup.attendances)::int attendances, "
                          "(select count(*) from teamup.invoices)::int invoices, (select count(*) from teamup.memberships)::int memberships")[0]
        print("Stored:", counts)
    finally:
        if run_id:
            # Lock or remove this exact run before touching its reports. If the worker
            # already started, the row lock waits and resumes after its commit.
            sql(ref, f"delete from teamup.import_runs where id = '{UUID(run_id)}';")
            if sql(ref, f"select exists(select 1 from teamup.imports where file_name like '{file_prefix}%') as published")[0]["published"]:
                sql(ref, "".join(f"delete from teamup.{t} where email like 'tu-volume-%@example.invalid';"
                                 for t in REPORT_TABLES)
                    + "delete from teamup.customers where email is null and name like 'Volume Person%';"
                    + f"delete from teamup.imports where file_name like '{file_prefix}%';")
    verdict = failures == 0 and slowest_chunk < CHUNK_LIMIT_S and publish_time < PUBLISH_LIMIT_S
    print(("PASS" if verdict else "FAIL") + f"  slowest chunk {slowest_chunk:.2f}s (<{CHUNK_LIMIT_S:.0f}s), "
          f"atomic publication {publish_time:.2f}s (<{PUBLISH_LIMIT_S:.0f}s)")
    sys.exit(0 if verdict else 1)


if __name__ == "__main__":
    main()
