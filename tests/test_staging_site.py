"""The test copy of the site must never reach the live app (scripts/staging_site.py).
Run: python3 -m unittest discover -s tests -p test_staging_site.py"""

import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import check_live_backend as live
import staging_site as staging


class StagingSiteTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        shutil.copytree(ROOT / "site", self.root / "site")

    def test_nothing_in_it_points_at_the_live_app(self):
        production = live.project_from_backend(live.site_backend(ROOT))
        self.assertNotEqual(production, staging.PROJECT)
        staging.rewrite(self.root / "site")
        for file in (self.root / "site").rglob("*"):
            if file.is_file():
                data = file.read_bytes()
                for live_address in (production, "app.tsunamipolo.org", "signup.tsunamipolo.org"):
                    self.assertNotIn(live_address.encode(), data, file.name)

    def test_it_reaches_staging_with_staging_s_public_key(self):
        staging.rewrite(self.root / "site")
        base = f"https://{staging.PROJECT}.supabase.co"
        self.assertEqual(live.site_backend(self.root), base)
        self.assertEqual(live.site_anon_key(self.root), staging.ANON_KEY)
        for name in ("index.html", "_headers"):
            policy = re.search(r"connect-src '[^;]*", (self.root / "site" / name).read_text()).group(0)
            self.assertIn(base, policy)

    def test_every_page_says_it_is_a_test(self):
        staging.rewrite(self.root / "site")
        for name in ("index.html", "offline.html"):
            self.assertIn("Test site", (self.root / "site" / name).read_text())
        self.assertIn("TEST", (self.root / "site" / "manifest.webmanifest").read_text())

    def test_it_stops_if_the_site_no_longer_looks_as_expected(self):
        config = self.root / "site" / "config.js"
        config.write_text(config.read_text().replace("supabaseAnonKey", "anonKey"))
        with self.assertRaises(ValueError):
            staging.rewrite(self.root / "site")

    def test_any_password_makes_an_address_for_staging(self):
        address = staging.db_url(" p@ss:w/rd#%?\n")
        self.assertEqual(live.project_from_db_url(address), staging.PROJECT)
        self.assertEqual(urllib.parse.unquote(urllib.parse.urlsplit(address).password), "p@ss:w/rd#%?")

    def test_it_can_still_be_stamped_and_published(self):
        staging.rewrite(self.root / "site")
        subprocess.run(["node", str(ROOT / "scripts" / "stamp-site.cjs"), str(self.root / "site"), "0123456789ab"],
                       check=True, capture_output=True)


if __name__ == "__main__":
    unittest.main()

    def test_headers_include_hsts(self):
        headers = (ROOT / "site" / "_headers").read_text()
        self.assertRegex(headers, r"Strict-Transport-Security:\s*max-age=\d+")
