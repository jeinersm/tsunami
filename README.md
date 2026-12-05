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

## Deploy checklist

Do all of this in **Stripe test mode** first. Never commit a Stripe key or the Supabase service-role key; secrets go
in Supabase secrets only.

1. **Database.** In the Supabase dashboard, SQL editor, run in order: `supabase/migrations/001_schema.sql`,
   `supabase/migrations/002_payment_fixes.sql`, `supabase/seed.sql`. (If 001 is already in, run only 002 and the seed.)
   Or with the CLI: `supabase link --project-ref vpmfdpfyziyjyicebbcc`, `supabase db push`, then run the seed in the SQL editor.
2. **Cron.** Database, Extensions: enable `pg_cron`. Then in the SQL editor:
   ```sql
   select cron.schedule('expire-holds','*/5 * * * *','select public.expire_holds()');
   ```
3. **Auth.** Authentication, URL Configuration: set the Site URL to where `site/` will live, and add it to the redirect
   URLs. Email provider on. Google is optional: if you want it, add a Google OAuth client under Providers and set
   `google: true` in `site/config.js`.
4. **Stripe (test mode).**
   - Settings, Customer emails: turn on receipts for successful payments and refunds.
   - Settings, Billing, Customer portal: turn it on and allow cancelling subscriptions.
   - Developers, Webhooks: add an endpoint `https://vpmfdpfyziyjyicebbcc.supabase.co/functions/v1/stripe-webhook` for
     `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`,
     `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `charge.refunded`.
     Copy its signing secret (`whsec_...`).
5. **Secrets and functions.**
   ```bash
   supabase secrets set STRIPE_SECRET_KEY=sk_test_... STRIPE_WEBHOOK_SECRET=whsec_... SITE_URL=https://your-site
   ```
   ```bash
   supabase functions deploy
   ```
   `supabase/config.toml` turns off Supabase's JWT check for `stripe-webhook` only (Stripe signs those requests instead).
6. **Site.** In `site/config.js` set `supabaseAnonKey` (Project Settings, API: the public anon key; safe to publish)
   and `siteUrl`. Host the `site/` folder on any static host (Netlify, Cloudflare Pages, Vercel or GitHub Pages).
7. **First coach.** Create your account on the site, then in the SQL editor:
   `update public.profiles set role = 'coach' where email = 'you@example.com';`
   After that, coaches promote others from Coach tools, Coaches.
8. **Test in test mode before any live key.** Card `4242 4242 4242 4242`, any future date, any CVC.
   - Pay for a drop-in; check the spot confirms and the receipt shows under Account.
   - Cancel before the cutoff; check the refund appears in Stripe and in payment history.
   - Fill a practice (set Field spots to 1), join the waitlist with a second account, cancel the first; check the
     "A spot opened" banner and pay.
   - Let a hold expire without paying, then pay in an old Checkout tab after someone else took the spot; check the
     automatic refund.
   - Buy a membership; check practices confirm without payment and "N of 8 used this month" counts; cancel it in
     Manage billing.
   - Cancel a practice from Coach tools; check every card payment is refunded.
   - Decline card `4000 0000 0000 0002`; check nothing is booked.
9. **Go live** only when James says so: swap in `sk_live_...` and a live-mode webhook secret, set `stripeMode: "live"`
   in `site/config.js`.

## What has been verified, and what has not

Verified here (local Postgres 16, Deno 2.9, Chromium):
- All database rules: 76 checks in `tests/db_test.sql`.
- The webhook logic against the real database (Stripe faked): payment confirms a spot; a retried webhook changes nothing;
  a late payment on a full practice is refunded automatically (with and without the cron having run); a second
  payment for one spot is refunded; a failed refund returns 500 so Stripe retries; forged signatures are rejected;
  memberships, membership invoices and dashboard refunds are recorded.
- All functions type-check. The site's flows in a browser, and that every call it makes matches the schema.

Not run, because it needs the real Supabase project or a Stripe account:
- `create-checkout`, `cancel-signup`, `cancel-practice` and `billing-portal` against real Stripe and Supabase Auth
  (they type-check, and their database calls are tested, but they have never been executed).
- Real Stripe Checkout pages, real webhook delivery, receipts, the Billing Portal, Google sign-in, email confirmation,
  password reset, the pg_cron job, and the site against real PostgREST and row-level security.
- Step 8 above covers all of these.

## Open questions for James

- **Free-cancellation cutoff.** The seed uses 24 hours before practice, which is a guess based on Fog. Change it in
  Coach tools, Prices and rules.
- **Prices.** Seeded from the slide's new prices: drop-in $15, monthly $60, quarterly $165, annual $600. The slide also
  shows the old prices ($10 / $45 / $125 / $460) crossed out; confirm the new ones apply from launch.
- **Saturdays at CCSF** are intermittent, so none are seeded; coaches add them in Coach tools (CCSF is in the pool list).
- **Stripe account.** Whether the team already has one, and which entity it belongs to.
- **Hosting and domain** for `site/`.
- **Google sign-in**: keep it or not (needs a Google OAuth client).
- **TeamUp migration**: James can export TeamUp data when ready; current members and their remaining entitlements
  still need a plan (for example, coaches mark their first practices paid, or a coupon in Stripe).
