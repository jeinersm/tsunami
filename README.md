# SF Tsunami practice signup

Replaces TeamUp for SF Tsunami Water Polo. Players tap Field or Goalies on a practice, pay with Stripe Checkout, and the
spot confirms automatically. Members (monthly, quarterly, annual; 8 practices a month) are confirmed without paying.

Stack: **Supabase** (Postgres, Auth, Edge Functions) + **Stripe Checkout** + a static site in `site/` using supabase-js.
Supabase project: `vpmfdpfyziyjyicebbcc`.

## How it fits together

| Piece | What it does |
|---|---|
| `supabase/migrations/001_schema.sql` | Tables, row-level security, and every signup rule: capacity, holds, waitlist, memberships, refunds. |
| `supabase/migrations/002_payment_fixes.sql` | Payment fixes (late or duplicate payments are refused and refunded, retried webhooks change nothing), practice cancellation, memberships from Stripe, pools list, 8 practices a month. |
| `supabase/seed.sql` | Launch prices, pools, membership plans, and Tue/Thu practices at MLK Jr. Pool for the next 12 weeks. |
| `supabase/functions/` | `create-checkout`, `stripe-webhook`, `cancel-signup`, `cancel-practice`, `billing-portal`. They move facts between Stripe and the database functions; they decide nothing themselves. |
| `site/` | The app: `index.html`, `app.js`, `styles.css`, `config.js`, and a pinned copy of supabase-js in `vendor/`. |
| `tests/` | Database tests, webhook tests, browser smoke test (see Testing). |
| `prototype/artifact-index.html` | The earlier claude.ai prototype the site was ported from. Reference only. |

Signup flow: tapping Field or Goalies calls `claim_spot`. If the database says `pending`, the spot is held for 35
minutes and the player goes straight to Stripe Checkout. `confirmed` (membership or a $0 practice) needs no payment.
`waitlist` shows their place. When a spot opens, the next person is moved up: members are confirmed, everyone else gets
a 2-hour hold and a "A spot opened, pay to claim it" banner with a Pay button. Unpaid holds are released by a cron job
every 5 minutes. If a payment arrives after the spot is gone, the webhook refunds it in full automatically.

## Testing

Everything below runs on a laptop with Postgres 16, Deno 2 and Node with Playwright. No Supabase or Stripe account is used.

```bash
createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql
```

Ends with `ALL DB TESTS PASSED` (76 checks). Uses `tests/auth_stub.sql` in place of Supabase's auth schema.

```bash
deno task check
```

Type-checks all five Edge Functions and the tests.

```bash
deno task test:functions
```

12 webhook tests against a real local Postgres with both migrations; only Stripe's API is faked, and webhook signatures
are made and verified with Stripe's own library. Connects to `postgres://postgres:postgres@127.0.0.1:5432` unless
`TEST_DATABASE_URL` is set, and creates a scratch database `tsunami_fn_test`.

```bash
node tests/site/smoke.cjs
```

Drives the site in Chromium with a recording fake of supabase-js, then checks every table, column, filter, database
function and argument the site uses against the real schema. Uses `PGHOST`/`PGUSER`/`PGPASSWORD` (defaults
127.0.0.1 / postgres / postgres). Set `SHOTS=/some/dir` to save screenshots.

**Post-deploy check against the real project** (needs a Supabase personal access token; creates two throwaway
`tsunami-e2e-*@example.com` accounts, reserves and gives up real spots, then deletes the accounts):

```bash
export SUPABASE_ACCESS_TOKEN=sbp_...
python3 tests/live/accounts.py setup vpmfdpfyziyjyicebbcc /tmp/live.json
node tests/live/site_live.cjs /tmp/live.json vpmfdpfyziyjyicebbcc
python3 tests/live/accounts.py cleanup vpmfdpfyziyjyicebbcc
```

`scripts/supabase_sql.py <ref> file.sql` (or `-c "sql"`) runs SQL on the project through the Management API.

## What is deployed (project `vpmfdpfyziyjyicebbcc`, Dec 12 2026)

| Piece | State |
|---|---|
| Database | `001_schema.sql`, `002_payment_fixes.sql` and `seed.sql` applied (recorded in `supabase_migrations.schema_migrations`). 24 practices, Tue Dec 15 2026 to Thu Mar 4 2027. |
| Settings | Drop-in $15, signups open 14 days ahead, free cancellation until 3 hours before, 28 field and 4 goalie spots. Plans: Monthly $60, Quarterly $165, Annual $600, 8 practices a month each. |
| Cron | `expire-holds` every 5 minutes (pg_cron). |
| Edge Functions | All five deployed. `stripe-webhook` has Supabase's JWT check off; the other four require a signed-in user. |
| Secrets | `SITE_URL=http://localhost:8080` for now. **`STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are not set yet.** Until they are, paying answers "Online payment is not set up yet" and the webhook answers 500, so Stripe retries any event later. |
| Auth | Email and password on, Google off. Site URL and redirects allow `http://localhost:8080` only. Supabase's built-in email sender is still in use. |
| Site | `site/config.js` has the project's public anon key. Not hosted anywhere yet. |

To try it now: `cd site && python3 -m http.server 8080`, then open http://localhost:8080. Paying needs the Stripe
steps below.

## Remaining setup

Do all of this in **Stripe test mode** first. Never commit a Stripe key or the Supabase service-role key, and never
paste one into a chat: secrets go only in the Supabase dashboard.

1. **Stripe (test mode).** In the Stripe dashboard with Test mode on:
   - Developers, API keys: copy the secret key (`sk_test_...`).
   - Developers, Webhooks: add an endpoint `https://vpmfdpfyziyjyicebbcc.supabase.co/functions/v1/stripe-webhook` for
     `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`,
     `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `charge.refunded`.
     Copy its signing secret (`whsec_...`).
   - Settings, Billing, Customer portal: turn it on and allow cancelling subscriptions.
   - Settings, Customer emails: turn on receipts for successful payments and refunds.
2. **Supabase secrets.** Dashboard, Edge Functions, Secrets: add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
   No redeploy is needed. (CLI alternative: `supabase secrets set STRIPE_SECRET_KEY=... STRIPE_WEBHOOK_SECRET=...`.)
   A live key (`sk_live_...`) is refused until you also set `STRIPE_ALLOW_LIVE=true`, so going live is a deliberate step.
3. **Hosting.** Put the `site/` folder on a static host (for example a subdomain of tsunamipolo.org on Netlify,
   Cloudflare Pages or GitHub Pages). Then set `siteUrl` in `site/config.js`, the `SITE_URL` secret, and
   Authentication, URL Configuration (Site URL and redirect URLs) to that address.
4. **Email.** Supabase's built-in sender is rate-limited and meant for testing only. Before players sign up, add custom
   SMTP (Authentication, Emails, SMTP settings) with a sender on the team's domain, for confirmation and password emails.
5. **First coach.** Create your account on the site, then in the SQL editor:
   `update public.profiles set role = 'coach' where email = 'you@example.com';`
   After that, coaches promote others from Coach tools, Coaches.
6. **Test in test mode before any live key.** Card `4242 4242 4242 4242`, any future date, any CVC.
   - Pay for a drop-in; check the spot confirms and the receipt shows under Account.
   - Cancel more than 3 hours before; check the refund appears in Stripe and in payment history.
   - Fill a practice (set Field spots to 1), join the waitlist with a second account, cancel the first; check the
     "A spot opened" banner and pay.
   - Let a hold expire without paying, then pay in an old Checkout tab after someone else took the spot; check the
     automatic refund.
   - Buy a membership; check practices confirm without payment and "N of 8 used this month" counts; cancel it in
     Manage billing.
   - Cancel a practice from Coach tools; check every card payment is refunded.
   - Decline card `4000 0000 0000 0002`; check nothing is booked.
7. **Go live** only when James says so: live secret key and a live-mode webhook secret, `STRIPE_ALLOW_LIVE=true`,
   and `stripeMode: "live"` in `site/config.js`.

Setting up a fresh Supabase project instead: run `001_schema.sql`, `002_payment_fixes.sql` and `seed.sql` in the SQL
editor (or `supabase link` then `supabase db push`), enable `pg_cron` and run
`select cron.schedule('expire-holds','*/5 * * * *','select public.expire_holds()');`, then `supabase functions deploy`
(`supabase/config.toml` turns off the JWT check for `stripe-webhook` only), and set the public anon key in `site/config.js`.

## What has been verified, and what has not

Verified locally (Postgres 16, Deno 2.9, Chromium):
- All database rules: 76 checks in `tests/db_test.sql`.
- The webhook logic against the real database (Stripe faked): payment confirms a spot; a retried webhook changes nothing;
  a late payment on a full practice is refunded automatically (with and without the cron having run); a second
  payment for one spot is refunded; a failed refund returns 500 so Stripe retries; forged signatures are rejected;
  memberships, membership invoices and dashboard refunds are recorded.
- All functions type-check. The site's flows in a browser, and that every call it makes matches the schema.

Verified on the real project (`tests/live/site_live.cjs`, 19 checks, test accounts deleted afterwards):
- Email sign-in; the live schedule, $15 price and MLK address; tapping Field holds the spot in the database and reaches
  the payment step; giving up a hold through `cancel-signup`; a membership confirms a goalie spot with no payment and
  shows "1 of 8 practices used"; cancelling it; row-level security (a player sees only their own signups and profile);
  coach tools load. Also: every function answers CORS preflight, rejects calls without a signed-in user, and the
  webhook refuses unsigned requests. The `expire-holds` cron job runs every 5 minutes and succeeds.

Not run yet, because Stripe is not connected:
- Real Checkout pages, webhook delivery, receipts, refunds, the Billing Portal, and membership purchase. Step 6 covers
  these. Also not run: Google sign-in, and confirmation and password-reset emails.

## Open questions for James

- **Hosting and domain** for `site/`, and where tsunamipolo.org is hosted today.
- **Stripe**: which team account, and who has dashboard access to add the webhook and keys.
- **Google sign-in**: keep it or not (needs a Google OAuth client).
- **Email sender** for sign-up and password emails (custom SMTP, step 4).
- **Saturdays at CCSF** are intermittent, so none are seeded; coaches add them in Coach tools (CCSF is in the pool list).
- **TeamUp migration**: James will export TeamUp data at switch-over. Plan: import it privately (never into this public
  repo), let each player connect their new account to their TeamUp history, and carry over remaining memberships and
  session credits. The import needs the actual TeamUp export files to map their columns.
