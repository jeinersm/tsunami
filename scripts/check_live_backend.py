#!/usr/bin/env python3
"""Before the site is published: does production already have every migration and Edge Function in this commit?

The site calls database functions and Edge Functions directly, so publishing it ahead of their rollout breaks it for
players (docs/deployment.md: deploy.yml takes them out, then starts the publish). The publish workflow runs this before
deploying and stops with a list of what is missing.

- Migrations: every file in supabase/migrations must be recorded in production's supabase_migrations.schema_migrations,
  read in a read-only transaction with the SUPABASE_DB_URL secret. Production may be ahead of the commit.
- Edge Functions: a GET using the site's public anon JWT must reach each function. A 404, 401, missing response,
  or server error stops the publish. This cannot tell whether a deployed function has this commit's code:
  redeploying changed functions is the deploy workflow's job (.github/workflows/deploy.yml).

The project is the one site/config.js points at, which is the backend the published site will call. SUPABASE_DB_URL
must name that same project (as the session pooler's user postgres.<project>, or a direct db.<project>.supabase.co
host); otherwise nothing is read, so one project's migrations can never vouch for another project's functions.
Run: SUPABASE_DB_URL=... python3 scripts/check_live_backend.py
With --project-ref it only checks that the two name one project, and prints it (deploy.yml deploys to that one).
Exits 1 when something is wrong, and 3 (NOT_YET) when production only lacks migrations or functions that are still to be
deployed: after a merge, pages.yml then leaves the publish to the deploy that is bringing them.
"""

import json
import os
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NOT_YET = 3
NOT_YET_ENDINGS = ("is not applied in production.", "is not deployed.")
QUERY = "select version from supabase_migrations.schema_migrations order by version"


def repo_migrations(root):
    return [path.name.split("_", 1)[0] for path in sorted((root / "supabase" / "migrations").glob("*.sql"))]


def repo_functions(root):
    folder = root / "supabase" / "functions"
    return sorted(p.name for p in folder.iterdir() if p.is_dir() and not p.name.startswith("_") and (p / "index.ts").exists())


def backend_from_config(text):
    match = re.search(r'supabaseUrl:\s*"(https://[a-z0-9]{20}\.supabase\.co)/?"', text)
    if not match:
        raise ValueError("site/config.js has no https://<project>.supabase.co supabaseUrl")
    return match.group(1)


def project_from_db_url(db_url):
    """The Supabase project a connection URL reaches. Errors never include the URL, which holds the password."""
    unknown = ValueError("SUPABASE_DB_URL does not name a Supabase project: use the session pooler URI (README, Backups).")
    try:
        parts = urllib.parse.urlsplit(db_url)
        user, host = urllib.parse.unquote(parts.username or ""), (parts.hostname or "").lower()
    except ValueError:
        raise unknown from None
    if parts.scheme not in ("postgres", "postgresql"):
        raise unknown
    pooler = re.fullmatch(r"postgres\.([a-z0-9]{20})", user)
    if pooler and host.endswith(".pooler.supabase.com"):
        return pooler.group(1)
    direct = re.fullmatch(r"db\.([a-z0-9]{20})\.supabase\.co", host)
    if direct:
        return direct.group(1)
    raise unknown


def project_from_backend(base):
    return urllib.parse.urlsplit(base).hostname.split(".", 1)[0]


def site_backend(root):
    return backend_from_config((root / "site" / "config.js").read_text())


def site_anon_key(root):
    text = (root / "site" / "config.js").read_text()
    match = re.search(r'supabaseAnonKey:\s*"([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)"', text)
    if not match:
        raise ValueError("site/config.js has no public anon JWT")
    return match.group(1)


def probe(url, anon_key):
    """(status, body) for a signed-out GET; status 0 when the request never got an answer."""
    req = urllib.request.Request(url, headers={"User-Agent": "tsunami-publish-check",
                                               "Authorization": " ".join(("Bearer", anon_key))})
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return response.status, None
    except urllib.error.HTTPError as error:
        with error:
            try:
                return error.code, json.loads(error.read(4096))
            except ValueError:
                return error.code, None
    except (urllib.error.URLError, TimeoutError, OSError):
        return 0, None


def applied_migrations(db_url, run=subprocess.run):
    env = {**os.environ, "PGOPTIONS": "-c default_transaction_read_only=on", "PGCONNECT_TIMEOUT": "20"}
    result = run(["psql", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", QUERY, db_url],
                 env=env, capture_output=True, text=True, timeout=60)
    if result.returncode != 0:
        raise RuntimeError(f"Could not read production's migrations (psql exit {result.returncode}).")
    return {line.strip() for line in result.stdout.splitlines() if line.strip()}


def production_ref(root, db_url):
    """The one project both the site and SUPABASE_DB_URL use. Raises ValueError when they differ."""
    site, database = project_from_backend(site_backend(root)), project_from_db_url(db_url)
    if database != site:
        raise ValueError(f"SUPABASE_DB_URL reaches project {database}, but the site calls {site}. "
                         "Checking one project's migrations against another's functions proves nothing.")
    return site


def check(root, db_url, run=subprocess.run, probe=probe):
    try:
        production_ref(root, db_url)
        base = site_backend(root)
    except ValueError as error:
        return [str(error)]
    problems = []
    try:
        applied = applied_migrations(db_url, run)
    except (RuntimeError, OSError, subprocess.TimeoutExpired) as error:
        problems.append(str(error) if isinstance(error, RuntimeError) else "Could not read production's migrations.")
    else:
        for version in repo_migrations(root):
            if version not in applied:
                problems.append(f"Migration {version} is not applied in production.")
    try:
        anon_key = site_anon_key(root)
    except ValueError as error:
        problems.append(str(error))
        return problems
    for name in repo_functions(root):
        status, _ = probe(f"{base}/functions/v1/{name}", anon_key)
        if status == 404:
            problems.append(f"Edge Function {name} is not deployed.")
        elif status in (0, 401) or status >= 500:
            problems.append(f"Could not check Edge Function {name} (answer: {status or 'none'}).")
    return problems


def main(argv=None):
    db_url = os.environ.get("SUPABASE_DB_URL", "")
    if not db_url:
        print("SUPABASE_DB_URL is not set, so production cannot be checked. Not publishing.", file=sys.stderr)
        return 1
    if argv == ["--project-ref"]:
        try:
            print(production_ref(ROOT, db_url))
        except ValueError as error:
            print(error, file=sys.stderr)
            return 1
        return 0
    problems = check(ROOT, db_url)
    if problems:
        print("Not publishing: production must have what this site needs (HANDOFF.md). Wait for the Deploy to production "
              "run, or fix these, then publish again:", file=sys.stderr)
        for problem in problems:
            print(f"- {problem}", file=sys.stderr)
        return NOT_YET if all(problem.endswith(NOT_YET_ENDINGS) for problem in problems) else 1
    print(f"Production has all {len(repo_migrations(ROOT))} migrations and {len(repo_functions(ROOT))} Edge Functions.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
