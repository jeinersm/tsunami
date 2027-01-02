#!/usr/bin/env python3
"""The view from outside: is the app working? alerts.yml runs this and keeps one GitHub issue for whatever is wrong.

The database checks itself every 5 minutes and tells admins by email and phone (check_app_health in
supabase/migrations/20261224010000_app_alerts.sql). This covers what it can't: Supabase being down or paused, that check
having stopped, and the nightly backup and drift workflows. GitHub emails James when the issue opens or gets a comment.

Each problem is reported once, when it starts, and the issue closes when everything works again. The open issue is also
the memory between runs: a hidden line in it lists the open problems. Issues here are public, so they say what kind of
problem it is and nothing about members or amounts.

Needs SUPABASE_DB_URL, and gh signed in with GH_TOKEN and GH_REPO. Run: python3 scripts/check_alerts.py
Exits 1 only if it could not report, so an open problem doesn't fail every run.
"""

import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import check_live_backend as live

ROOT = Path(__file__).resolve().parents[1]
TITLE = "Something in the app needs a look"

PROBLEMS = {
    "site": "The site isn't loading.",
    "site_redirect": "The legacy signup redirect domain isn't loading.",
    "functions": "The server functions aren't answering, so paying and cancelling may fail.",
    "schedule": "The app can't read from the database, though the database answers.",
    "database": "The database isn't answering, so nobody can sign in or book. Supabase may have paused the project.",
    "alerts": "The database's own 5-minute check has stopped, so admins aren't being alerted.",
    "emails": "Emails aren't going out. At least one has waited over 30 minutes or was given up on.",
    "errors": "The app is failing on people's phones: 20 or more new errors in an hour. See Club tools, Reports.",
    "space": "The database is over 80% full. At 500 MB Supabase may stop the app.",
    "money": "The money check found a difference between Stripe and the app. See Club tools, Reports.",
    "disputes": "A payment needs an admin. See Club tools, Reports.",
    "money_late": "The nightly money check hasn't run for over a day.",
    "backup": "The last nightly backup failed, or there is no recent one.",
    "drift": "The nightly check of the database against the code failed or found a difference.",
}
NAMES = {
    "site_redirect": "legacy signup redirect",
    "site": "the site",
    "functions": "the server functions",
    "schedule": "what the app reads",
    "database": "the database",
    "alerts": "the 5-minute check",
    "emails": "emails",
    "errors": "the app on phones",
    "space": "database space",
    "money": "the money check",
    "disputes": "payments",
    "money_late": "the nightly money check",
    "backup": "the nightly backup",
    "drift": "the nightly database check",
}

# Two are enough to tell whether functions run at all, and both matter for payments. A missing function already stops a
# deploy.
FUNCTIONS = ("create-checkout", "stripe-webhook")

WORKFLOWS = {"backup.yml": "backup", "backup-freshness.yml": "backup", "drift.yml": "drift"}

DATABASE_CHECK = """
begin read only;
select to_json(public.app_problems() || case
  when exists (select 1 from public.app_health where checked_at > now() - interval '20 minutes') then '{}'::text[]
  else '{alerts}' end);
commit;
"""


def psql(db, sql):
    """The output, or None if the database didn't answer. db is a local name or a connection URL."""
    try:
        done = subprocess.run(["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-d", db], input=sql,
                              env={**os.environ, "PGCONNECT_TIMEOUT": "20"}, capture_output=True, text=True, timeout=60)
    except subprocess.TimeoutExpired:
        return None
    return done.stdout if done.returncode == 0 else None


def database_problems(db):
    """The problems the database knows about, or None if it didn't answer."""
    answer = psql(db, DATABASE_CHECK)
    return None if answer is None else json.loads(answer)


def fetch(url):
    """(status, text); status 0 when there was no answer."""
    request = urllib.request.Request(url, headers={"User-Agent": "tsunami-alerts"})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status, response.read(200_000).decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        error.close()
        return error.code, ""
    except (urllib.error.URLError, OSError):
        return 0, ""


def site_works(url, fetch=fetch):
    status, text = fetch(url)
    return status == 200 and "app.js" in text


def functions_work(root, probe=live.probe):
    base, key = live.site_backend(root), live.site_anon_key(root)
    statuses = [probe(f"{base}/functions/v1/{name}", key)[0] for name in FUNCTIONS]
    return all(status not in (0, 401, 404) and status < 500 for status in statuses)


def read_status(url, key):
    request = urllib.request.Request(url, headers={"User-Agent": "tsunami-alerts", "apikey": key})
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            return response.status
    except urllib.error.HTTPError as error:
        error.close()
        return error.code
    except (urllib.error.URLError, OSError):
        return 0


NO_LETTER = "00000000-0000-0000-0000-000000000000"


def database_answers(root, read=read_status):
    """Asks for a visitor's letter that doesn't exist: one of the few things the database does for someone who hasn't
    signed in. It also counts as use, which keeps Supabase from pausing the project (the database's
    own scheduled jobs may not)."""
    return read(f"{live.site_backend(root)}/rest/v1/rpc/visitor_letter?p_id={NO_LETTER}", live.site_anon_key(root)) == 200


def holds_up(works, wait=time.sleep):
    """True if it works on any of three tries over a minute, so one lost request alerts nobody."""
    for pause in (20, 40, 0):
        if works():
            return True
        wait(pause)
    return False


def failed_workflows(conclusions):
    """conclusions(file) lists a workflow's finished runs on main, newest first."""
    failed = set()
    for name, problem in WORKFLOWS.items():
        ran = [result for result in conclusions(name) if result != "cancelled"]
        if ran and ran[0] != "success":
            failed.add(problem)
    return sorted(failed)


def gh(*arguments, body=None):
    return subprocess.run(["gh", *arguments], input=body, check=True, capture_output=True, text=True, timeout=60).stdout


def conclusions(name):
    path = f"repos/{os.environ['GH_REPO']}/actions/workflows/{name}/runs?branch=main&status=completed&per_page=10"
    return [run["conclusion"] for run in json.loads(gh("api", path))["workflow_runs"]]


class Issues:
    """Only an issue this workflow opened counts: anyone can open one with the same title."""

    def find(self):
        # Not gh issue list --app: it finds nothing, so every run would open another issue and none would close.
        path = f"repos/{os.environ['GH_REPO']}/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100"
        found = json.loads(gh("api", path))
        return next(((issue["number"], issue["body"]) for issue in found if issue["title"] == TITLE), None)

    def create(self, body):
        gh("issue", "create", "--title", TITLE, "--assignee", os.environ["GH_REPO"].split("/")[0], "--body-file", "-",
           body=body)

    def edit(self, number, body):
        gh("issue", "edit", str(number), "--body-file", "-", body=body)

    def comment(self, number, text):
        gh("issue", "comment", str(number), "--body-file", "-", body=text)

    def close(self, number, text):
        gh("issue", "close", str(number), "--comment", text)


def remembered(body):
    match = re.search(r"<!-- open: ([a-z_, ]*) -->", body)
    return [name for name in (match.group(1).split(", ") if match else []) if name in PROBLEMS]


def issue_body(problems, run):
    lines = [f"- {PROBLEMS[name]}" for name in problems]
    return "\n".join([*lines, "", f"Last change found by {run}. This closes itself when everything works again. "
                      "What to do: docs/runbook.md.", "", f"<!-- open: {', '.join(problems)} -->", ""])


def report(problems, issues, run):
    """Opens, updates or closes the issue, so that GitHub sends one email per new problem."""
    found = issues.find()
    before = remembered(found[1]) if found else []
    if not problems:
        if found:
            works = "Working again: " + ", ".join(NAMES[name] for name in before) if before else "Everything works"
            issues.close(found[0], f"{works}. ({run})")
        return
    if not found:
        issues.create(issue_body(problems, run))
        return
    # GitHub sends no email for an edit, so a new problem is also a comment.
    new = [name for name in problems if name not in before]
    if new:
        issues.comment(found[0], "Also: " + " ".join(PROBLEMS[name] for name in new) + f" ({run})")
    if before != problems:
        issues.edit(found[0], issue_body(problems, run))


def site_urls(root):
    text = (root / "site" / "config.js").read_text()
    primary = re.search(r'siteUrl:[^\n]*"(https://[^"]+)"', text)
    if not primary:
        raise ValueError("Could not find siteUrl in site/config.js")
    moved = re.search(r'movedFrom:\s*"(https://[^"]+)"', text)
    return primary.group(1), (moved.group(1) if moved else None)


def main():
    db = os.environ.get("SUPABASE_DB_URL", "")
    try:
        live.production_ref(ROOT, db)
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    site, moved_from = site_urls(ROOT)
    problems = []
    if not holds_up(lambda: site_works(site)):
        problems.append("site")
    if moved_from and not holds_up(lambda: site_works(moved_from)):
        problems.append("site_redirect")
    if not holds_up(lambda: functions_work(ROOT)):
        problems.append("functions")
    in_database = database_problems(db) if holds_up(lambda: psql(db, "select 1") is not None) else None
    if in_database is None:
        problems.append("database")
    else:
        problems += in_database + ([] if holds_up(lambda: database_answers(ROOT)) else ["schedule"])
    try:
        problems += failed_workflows(conclusions)
        report(problems, Issues(), os.environ.get("RUN", "a run by hand"))
    except subprocess.SubprocessError as error:
        print(f"Could not report to GitHub: {getattr(error, 'stderr', '') or 'no answer'}", file=sys.stderr)
        return 1
    print("\n".join(PROBLEMS[name] for name in problems) or "Everything works.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
