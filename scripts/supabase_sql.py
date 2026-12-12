#!/usr/bin/env python3
"""Run SQL on a Supabase project through the Management API (no database password needed).

Usage:
  SUPABASE_ACCESS_TOKEN=sbp_... python3 scripts/supabase_sql.py <project-ref> file.sql [file2.sql ...]
  SUPABASE_ACCESS_TOKEN=sbp_... python3 scripts/supabase_sql.py <project-ref> -c "select 1"

Each file runs as one request (one transaction unless the file manages its own). Prints the rows returned as JSON.
Exits non-zero on the first error. The token is a personal access token (Supabase dashboard, Account, Access Tokens).
"""
import json
import os
import sys
import urllib.error
import urllib.request


def run(ref: str, sql: str, label: str) -> list:
    token = os.environ.get("SUPABASE_ACCESS_TOKEN", "")
    req = urllib.request.Request(
        f"https://api.supabase.com/v1/projects/{ref}/database/query",
        data=json.dumps({"query": sql}).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {token}", "User-Agent": "tsunami-deploy"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=180) as res:
            body = res.read().decode()
    except urllib.error.HTTPError as e:
        detail = e.read().decode()[:2000]
        sys.exit(f"{label}: HTTP {e.code}: {detail}")
    return json.loads(body) if body else []


def main() -> None:
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    ref, args = sys.argv[1], sys.argv[2:]
    if args[0] == "-c":
        jobs = [("-c", args[1])]
    else:
        jobs = [(p, open(p, encoding="utf-8").read()) for p in args]
    for label, sql in jobs:
        rows = run(ref, sql, label)
        print(json.dumps({"ran": label, "rows": rows}, default=str))


if __name__ == "__main__":
    main()
