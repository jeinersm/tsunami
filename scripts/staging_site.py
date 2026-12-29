#!/usr/bin/env python3
"""Turns site/ into the test copy: it talks to the staging project, and every page says it is a test.

staging.yml runs it in its own checkout, before anything else, so that check_live_backend.py then refuses a database
that isn't staging's. Don't commit what it changes. Run: python3 scripts/staging_site.py
"""

import json
import re
import urllib.parse
from pathlib import Path

import check_live_backend as live

PROJECT = "itiytjxbshskghtlicbk"   # "SF Tsunami Staging"
DB_HOST = "aws-0-us-west-2.pooler.supabase.com:5432"   # Connect, Session pooler
SITE_URL = "https://staging.sf-tsunami-signup.pages.dev"
# Public by design, like the one in site/config.js: row-level security protects the data.
ANON_KEY = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml0aXl0anhic2hza2dodGxpY2JrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc3MDg5MjAsImV4cCI6"
    "MjExMzI4NDkyMH0."
    "3X4ULo9UO-42mNuhmUVfoVfgK6H7xitBHo55VJWyqaI")
BANNER = ('<p style="margin:0;padding:8px 12px;background:#ff4f00;color:#000;text-align:center;font:600 15px sans-serif">'
          "Test site. Bookings and payments here aren't real.</p>")


def db_url(password):
    """Staging's database address. Symbols in the password are encoded, so any password works as it was copied."""
    return f"postgresql://postgres.{PROJECT}:{urllib.parse.quote(password.strip(), safe='')}@{DB_HOST}/postgres"


def rewrite(site):
    def edit(name, *changes):
        file = site / name
        text = file.read_text()
        for pattern, new, *rest in changes:
            expected = rest[0] if rest else 1
            text, count = re.subn(pattern, lambda _: new, text)
            if count != expected:
                raise ValueError(f"{name}: expected {expected} {pattern}, found {count}")
        file.write_text(text)

    production = live.site_backend(site.parent)
    backend = f"https://{PROJECT}.supabase.co"
    edit("config.js",
         (re.escape(production), backend),
         (re.escape(live.site_anon_key(site.parent)), ANON_KEY),
         (r"https://app\.tsunamipolo\.org", SITE_URL),
         (r'movedFrom: "[^"]*"', 'movedFrom: ""'),
         # Phone alerts need staging's own key pair. Empty hides them.
         (r'vapidPublicKey: "[^"]*"', 'vapidPublicKey: ""'))
    edit("_headers", (re.escape(production), backend))
    edit("index.html", (re.escape(production), backend, 2), (r"<body[^>]*>", "<body>\n" + BANNER))
    edit("offline.html", (r"<body[^>]*>", "<body>\n" + BANNER))
    manifest = site / "manifest.webmanifest"
    manifest.write_text(json.dumps({**json.loads(manifest.read_text()), "name": "TEST SF Tsunami", "short_name": "TEST"},
                                   indent=2) + "\n")


if __name__ == "__main__":
    rewrite(Path(__file__).resolve().parents[1] / "site")
    print(f"site/ now points at staging ({PROJECT}).")
