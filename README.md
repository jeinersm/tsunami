# SF Tsunami practice signup

Replaces TeamUp for SF Tsunami Water Polo. Players tap Field or Goalies on a practice, pay with Stripe Checkout, and the
spot confirms automatically. Members (monthly, quarterly, annual; 8 practices a month) are confirmed without paying.
Coaches run practices, events and tournaments, member tiers, payments and refunds from Coach tools.

Stack: **Supabase** (Postgres, Auth, Edge Functions) + **Stripe Checkout** + a static site in `site/` using supabase-js.
Supabase project: `vpmfdpfyziyjyicebbcc`. Live at https://app.tsunamipolo.org.

**New to this code? Start with the [maintainer guide](docs/maintainer-guide.md).** It goes from a fresh computer to your
first change being live. This file covers what is in the repo and setting up a new project.

## Install on a phone

Open [SF Tsunami Practice Signup](https://app.tsunamipolo.org/) and tap **Install Tsunami** on the sign-in or Practices screen.

- **iPhone or iPad** — In Safari, tap **Share**, then **Add to Home Screen**. If **Open as Web App** appears, turn it on, then tap **Add**. [Apple’s instructions](https://support.apple.com/guide/iphone/iphea86e5236/ios)
- **Android** — Follow Chrome’s install prompt. You can also open Chrome’s **More** menu and choose **Install and create shortcut**. [Chrome’s instructions](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid)

Open **Tsunami** from your Home Screen and sign in. Practice signup and payment require an internet connection.

## Where to read more

| To learn | Read |
|---|---|
| How to get started, how a change goes live, and the jobs that keep the app running | [docs/maintainer-guide.md](docs/maintainer-guide.md) |
| Steps for common changes: a rule, a table, a feature switch, a screen, an email | [docs/how-to-change.md](docs/how-to-change.md) |
| Which file does what | [docs/code-map.md](docs/code-map.md) |
| What the club's words and the code's words mean | [docs/glossary.md](docs/glossary.md) |
| How the pieces fit, where each rule lives, how a booking and a payment move | [docs/architecture.md](docs/architecture.md) |
| Why it is built this way | [docs/decisions/](docs/decisions/) |
| What the app should do: prices, refunds, waitlist, memberships, staff levels | [docs/business-rules.md](docs/business-rules.md) |
| Every booking and payment state | [booking](docs/booking-state-transitions.md) and [payment](docs/payment-state-transitions.md) state transitions |
| The tables and how they connect | [docs/data-model.md](docs/data-model.md), and the whole current database in `supabase/schema.sql` |
| What each Coach tools screen does | [docs/coach-tools.md](docs/coach-tools.md) |
| Stripe, secrets, hosting, email, sign-in settings, the test-mode checklist, going live | [docs/deployment.md](docs/deployment.md) |
| What to do when something breaks | [docs/runbook.md](docs/runbook.md) |
| Who should have access to what, for the board | [docs/board-continuity.md](docs/board-continuity.md) |
| Nightly backups and restoring one | [docs/backups.md](docs/backups.md) |
| Every test suite in detail, including the live checks | [docs/testing.md](docs/testing.md) |
| What has been verified, and what has not | [docs/verification.md](docs/verification.md) |
| The migrations to Dec 25 in one line each, and the status log to Dec 22 | [docs/history.md](docs/history.md) |
| Switch-over from TeamUp | [run sheet](docs/cutover-run-sheet-template.md) and [member announcement](docs/member-announcement-draft.md) |

## What is in the repo

| Piece | What it does |
|---|---|
| `supabase/migrations/` | Tables, row-level security and every rule: capacity, holds, waitlist, memberships, refunds. Never edit one that has been applied; add a new one. [docs/history.md](docs/history.md) lists each. |
| `supabase/schema.sql`, `docs/data-model.md`, `supabase/functions/_shared/db_types.ts` | Generated from the migrations by `scripts/schema_snapshot.sh`: the database as it stands, a diagram of its tables, and the types of every database function the Edge Functions may call. |
| `supabase/seed.sql` | Launch prices, pools, membership plans, and Tue/Thu practices at MLK Jr. Pool for the next 12 weeks. |
| `supabase/functions/` | The Edge Functions. They move facts between Stripe, email, phones and the database, and decide nothing themselves. [docs/code-map.md](docs/code-map.md#edge-functions-supabasefunctions) lists each. |
| `site/` | The app: plain JavaScript, HTML and CSS with no build step. [docs/code-map.md](docs/code-map.md#the-site-site) says which file does what. |
| `PRIVACY_POLICY_DRAFT.md` | Approved by James (Dec 24) and checked against what the app does. Not published yet; James publishes it through Coach tools, Setup. |
| `tests/` | Database tests, function tests, browser checks, a rush test, and live checks against the real project (see Testing). |
| `scripts/` | Backups and restore, the schema snapshot, the pre-publish production check, the nightly drift check, SQL through the Management API. |

## Setup

Do everything in **Stripe test mode** first. Never commit a Stripe key or the Supabase service-role key, and never
paste one into a chat: secrets go only in the Supabase dashboard (or `supabase secrets set`).

**Run the site on your computer:** follow [Look at the app without touching the live
one](docs/maintainer-guide.md#look-at-the-app-without-touching-the-live-one). Serving `site/` as it is connects to the live
app, because `site/config.js` names the live database.

**A fresh Supabase project:**

1. Enable the `pg_cron` and `pg_net` extensions. Run every file in `supabase/migrations/` in order, then
   `supabase/seed.sql` (SQL editor, or `supabase link` then `supabase db push`).
2. Check that the migrations scheduled their jobs: `select jobname, schedule from cron.job;`. If `pg_cron` was off when
   they ran, turn it on and run `scripts/restore_extras.sql`, which adds them all.
3. Make a long random token and store it twice: as the `MONEY_CHECK_TOKEN` function secret, and in Vault with
   `select vault.create_secret('<token>', 'money_check_token');`. Also
   `select vault.create_secret('https://<ref>.supabase.co', 'project_url');`. The scheduled jobs use both to call
   the Edge Functions.
4. `supabase functions deploy` (`supabase/config.toml` turns off the JWT check for `stripe-webhook`, `money-check`,
   `send-push`, `send-email`, `send-refunds` and `calendar` only), then set the public anon key in `site/config.js`.
5. Function secrets: `SITE_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `MONEY_CHECK_TOKEN`, `SMTP_USER`,
   `SMTP_PASSWORD`, and for phone alerts `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. A live Stripe key
   is refused until `STRIPE_ALLOW_LIVE=true` is also set.
6. Stripe's webhook endpoint, the billing portal, sign-in settings, custom SMTP and the first admin: follow
   [docs/deployment.md](docs/deployment.md), Remaining setup, steps 1 to 5.

**Going live** happens only when James says so: [docs/deployment.md](docs/deployment.md), step 7, starting with
`select public.clear_test_mode_data();`.

**Rolling out a change** happens by itself after a merge: tests, test site, live database, Edge Functions, then the site.
Never apply a migration to production by hand, because the next deploy then stops. See
[How a change reaches players](docs/maintainer-guide.md#how-a-change-reaches-players).

## Backups

The Free plan keeps no backups, so `.github/workflows/backup.yml` makes an encrypted one every night, kept 90 days, and
a restore rehearsal workflow checks that one can be restored. Setup (two GitHub secrets, `SUPABASE_DB_URL` and
`BACKUP_PASSPHRASE`) and the restore steps are in [docs/backups.md](docs/backups.md).

## Testing

The local suites use Postgres 17, Deno 2 and Node with Playwright.
[GitHub Actions](.github/workflows/tests.yml) runs them with disposable Postgres and fake Stripe on every pull request.
Options, the time-of-day runs, the live checks against the real project and the real Stripe test-mode runs are in
[docs/testing.md](docs/testing.md).

**Database rules** (uses `tests/auth_stub.sql` in place of Supabase's auth schema; ends with `ALL DB TESTS PASSED`):

```bash
createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql
psql -v ON_ERROR_STOP=1 -q t1 -f tests/callable_functions_test.sql
```

`tests/callable_functions.txt` lists every database function that players or signed-out visitors can call, and the check
each one makes (`admin`, `coach`, `own`, `public` with a reason, or `delegates:` to the function that checks).
`tests/callable_functions_test.sql` fails CI for a new callable function without a line, or a function whose check no
longer appears in its body, and prints the line it expects.

**After adding a migration** ([the steps](docs/how-to-change.md#a-database-rule)), run `python3 tests/check_migrations.py`, then
`scripts/schema_snapshot.sh` to regenerate `supabase/schema.sql`, `docs/data-model.md` and the Edge Functions'
`db_types.ts`. Commit all three; CI fails if they are out of date. The migrations stay the source of truth; the snapshot, or its diff in a pull request, shows what runs.

**Edge Functions** (type check, lint, then tests against a real local Postgres with all migrations; only Stripe's API is
faked, and webhook signatures are made and verified with Stripe's own library):

```bash
deno task check
deno task lint
deno fmt --check
deno task test:functions
```

The function tests connect to `postgres://postgres:postgres@127.0.0.1:5432` unless `TEST_DATABASE_URL` is set. Lint
settings are in `deno.json`: the bundled Supabase SDK is skipped, and three rules are off because they do not fit this
code (`no-window`, `no-window-prefix`, `no-import-prefix`). `SEQUENCE_SEED=n` replays one run of the generated booking
sequences.

**The site in a browser** (Chromium with a recording fake of supabase-js; every call the site makes is checked against
the real schema; uses `PGHOST`/`PGUSER`/`PGPASSWORD`, default 127.0.0.1 / postgres / postgres):

```bash
npm ci --prefix tests/site
(cd tests/site && npx playwright install chromium)
node tests/site/smoke.cjs
node tests/site/header_fit.cjs
```

`DEVICE="iPhone 13"`, `DARK=1` and `AXE=tests/site/node_modules/axe-core/axe.min.js` run it as a phone, in dark mode, or
with axe-core's WCAG 2.1 A and AA checks.

**Many players at once** (never point it at the real project; set Postgres `max_connections` above 100):

```bash
python3 -m pip install -r tests/rush/requirements.txt
python3 tests/rush/rush_test.py
```

**CI hygiene.** Every GitHub Action is pinned to a full commit SHA with its version in a comment, checked by
`python3 tests/check_actions_pinned.py`; Dependabot opens a weekly pull request for action and Playwright updates.

**A problem only someone else can see:** ask them to open the site with `?debug=1`, do what goes wrong, press
**Copy log** in the yellow panel and paste it. `site/debug.js` records taps, scrolls and focus changes with where in the
code they came from, and no names or contact details.
