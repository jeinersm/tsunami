# SF Tsunami practice signup

Replaces TeamUp for SF Tsunami Water Polo. Players tap Field or Goalies on a practice, pay with Stripe Checkout, and the
spot confirms automatically. Members (monthly, quarterly, annual; 8 practices a month) are confirmed without paying.
Coaches run practices, events and tournaments, member tiers, payments and refunds from Coach tools.

Stack: **Supabase** (Postgres, Auth, Edge Functions) + **Stripe Checkout** + a static site in `site/` using supabase-js.
Supabase project: `vpmfdpfyziyjyicebbcc`.

## How it fits together

| Piece | What it does |
|---|---|
| `supabase/migrations/001_schema.sql` | Tables, row-level security, and every signup rule: capacity, holds, waitlist, memberships, refunds. |
| `supabase/migrations/002_payment_fixes.sql` | Payment fixes (late or duplicate payments are refused and refunded, retried webhooks change nothing), practice cancellation, memberships from Stripe, pools list, 8 practices a month. |
| `supabase/migrations/003_admin.sql` | Coach admin: tiers, refund windows (full, then a percentage, then none), price lock, events and tournaments, invites, versioned agreements, receipt numbers, the payments view, coach refunds and member stats. |
| `supabase/migrations/004_refund_left.sql` … `010_coach_add.sql` | 004: refunds never exceed what is left of a payment. 005: TeamUp's rules (Dec 12), Complimentary, Olympic Club, bootcamp credits, required profile, USA Water Polo agreement, email outbox. 006: TeamUp import, connected automatically by email. 007: ACH memberships, annual plan as one payment. 008: failed renewals. 009: discount codes. 010: a coach adds or charges someone after a session. |
| `supabase/migrations/017_security.sql` | Security: new database functions start closed to players and visitors; coach powers need two-step sign-in; a coach can only promote a confirmed email and the last coach cannot be removed; payment and agreement records survive account deletion; practices with signups (or TeamUp registrations) cannot be deleted or cancelled around the refunds; agreement links must be `https://`. |
| `supabase/seed.sql` | Launch prices, pools, membership plans, and Tue/Thu practices at MLK Jr. Pool for the next 12 weeks. |
| `supabase/functions/` | `create-checkout`, `stripe-webhook`, `cancel-signup`, `cancel-practice`, `billing-portal`, `refund-payment`, `discount-sync`, `charge-saved-card`. They move facts between Stripe and the database functions; they decide nothing themselves. |
| `site/` | The app: `index.html`, `app.js`, `styles.css`, `config.js`, and a pinned copy of supabase-js in `vendor/`. |
| `tests/` | Database tests, webhook tests, browser smoke test (see Testing). |
| `prototype/artifact-index.html` | The earlier claude.ai prototype the site was ported from. Reference only. |

Signup flow: tapping Field or Goalies calls `claim_spot`. If the database says `pending`, the spot is held for 35
minutes and the player goes straight to Stripe Checkout. `confirmed` (membership, Complimentary, a credit or a $0
practice) needs no payment. `waitlist` shows their place. Signups open 7 days before. When a spot opens more than 3
hours before the start, the next waitlisted member whose membership covers it is signed up automatically; otherwise the
next person gets 30 minutes to claim it (and pay), with a "A spot opened" banner. From 8 PM to 9 AM claim windows and
cancel cutoffs stop counting. Unpaid holds are released by a cron job every 5 minutes. If a payment arrives after the
spot is gone, the webhook refunds it in full automatically.

Refunds when a player cancels (TeamUp's rule, Dec 12; set in Coach tools, Setup, and locked on a practice once anyone
signs up):
- **2 hours** or more before: full refund. Members get the practice back.
- Later: a late cancel with no refund. For members it counts against their 8 practices that month.
- A coach removing someone, or cancelling the practice, always refunds in full. Events can be set to "No refunds".

## Coach tools

- **Practices**: add practices and events or tournaments, edit them, see what needs attention (failed refunds, open
  holds). On each card: the roster with phone, emergency contact and USAWP number, Mark paid, No-show (after it ends),
  Remove, Invite, Copy emails (for a Google Group or Bcc), and Cancel. Once a session has started, **Add player** adds
  someone who came without signing up: their membership, Complimentary plan or a credit covers it as usual; otherwise
  they owe it (a Pay button in their app and a Pay link to send), paid another way, no charge, or **Charge card** if
  they turned on Coach charges on their Account page.
- **Events and tournaments**: a name, an optional end day for multi-day events, their own price, who can sign up
  (everyone, certain tiers, or invite only), signups open right away or by tier, and the usual refund rules or none.
  Memberships and Comp do not cover events; everyone pays the event price.
- **Members**: search, filters (Pending agreements, USAWP expired, Coaches, Paying members, each tier), practices,
  cancels, late cancels and no-shows over 90 days or all time, and a detail view with contact, USAWP, birthday with age
  on Dec 31, emergency contact and sign-in method. Set a tier (optionally until a date) and make or remove coaches here.
- **Tiers**: Drop In and Member are automatic (by membership). Comp (free practices) and Blocked (cannot sign up) are
  set by a coach. Add your own: a practice price, practices included each month, and early access in hours for
  practices and for events.
- **Payments**: every payment with a receipt number, filters by status (Paid, Partly refunded, Refunded) and practice
  date, totals, and a Refund button for any amount up to what is left. Refunds made in Stripe show up here too.
  Above it: **Still owed** (players a coach added who have not paid: Charge card, Copy Pay link, Mark paid, Waive) and
  **Failed membership payments** (Stripe's retries, and when coverage stops).
- **Setup**: prices and refund rules (with who changed them last), tiers, agreements (code of conduct and privacy
  policy, versioned; publishing a new version asks everyone to agree again), memberships, **discount codes** (% off,
  dates, usage limit, drop-ins and/or memberships, never Olympic Club; players type a code, there is no list), pools and
  coaches.

**Two-step sign-in.** Coaches see players' contact, emergency and medical details and can refund payments, so Coach
tools need a 6-digit code from an authenticator app (1Password, Google Authenticator, Authy, Microsoft Authenticator)
in every session. The first time a coach opens Coach tools they scan a QR code to set it up; after that they type the
code each time they sign in, within 15 minutes or Supabase signs them out ("Limit duration of AAL1 sessions").
The database enforces it (`is_coach()` requires it), not only the page. Players are never
asked. A coach who loses their phone: in the Supabase dashboard, Authentication, Users, open their account and delete
the authenticator factor; they set it up again on their next visit.

**Deleting accounts.** An account with payments or agreement acceptances cannot be deleted (the club keeps those
records). Set the player's tier to Blocked instead.

Email to players is not built in: Copy emails gives a list to paste into a Google Group post or Bcc.

## Testing

Everything below runs on a laptop with Postgres 16, Deno 2 and Node with Playwright. No Supabase or Stripe account is used.

```bash
createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql
```

Ends with `ALL DB TESTS PASSED` (425 checks). Uses `tests/auth_stub.sql` in place of Supabase's auth schema.

```bash
deno task check
```

Type-checks all the Edge Functions and the tests.

```bash
deno task test:functions
```

58 tests against a real local Postgres with all migrations: the webhook, refunds, coach charges to a saved card, the money check, closing an account,
where Stripe sends payers back, and how the functions read a coach's two-step sign-in from the token. Only Stripe's API is faked, and
webhook signatures are made and verified with Stripe's own library. Connects to
`postgres://postgres:postgres@127.0.0.1:5432` unless `TEST_DATABASE_URL` is set, and creates scratch databases
`tsunami_fn_test` and `tsunami_fn_refunds`.

```bash
node tests/site/smoke.cjs
```

Drives the site in Chromium with a recording fake of supabase-js, then checks every table, column, filter, database
function and argument the site uses against the real schema. Uses `PGHOST`/`PGUSER`/`PGPASSWORD` (defaults
127.0.0.1 / postgres / postgres). Cases 35 and 36 cover coach two-step sign-in (not yet run: Playwright was not
installed when they were written). Set `SHOTS=/some/dir` to save screenshots.

**Post-deploy check against the real project** (needs a Supabase personal access token; creates two throwaway
`tsunami-e2e-*@example.com` accounts and a `tsunami-e2e-event`, reserves and gives up real spots, then deletes them).
Setup gives the test coach an authenticator and writes its secret to the JSON file (mode 600), so the tests can type
the coach's code (`tests/live/totp.cjs`):

```bash
export SUPABASE_ACCESS_TOKEN=sbp_...
python3 tests/live/accounts.py setup vpmfdpfyziyjyicebbcc /tmp/live.json
node tests/live/site_live.cjs /tmp/live.json vpmfdpfyziyjyicebbcc
python3 tests/live/accounts.py cleanup vpmfdpfyziyjyicebbcc
```

Both live checks take `SITE=https://signup.tsunamipolo.org` to test the hosted site instead of a local copy, and
`STEPS=I,J` runs only some of the payment steps.

**Real Stripe test-mode payments against the real project** (needs the Stripe test keys set on the project and network
access to Stripe's checkout and billing pages; it serves the site on `http://localhost:8080`, and Stripe returns there). It pays on Stripe's hosted
Checkout with test cards, lets Stripe deliver the webhooks, and checks the database after each step. It refuses to pay
unless the Checkout session is a test-mode one. It adds practices named `tsunami-e2e-*`, which cleanup deletes.

```bash
python3 tests/live/accounts.py setup vpmfdpfyziyjyicebbcc /tmp/live.json
node tests/live/stripe_live.cjs /tmp/live.json vpmfdpfyziyjyicebbcc
python3 tests/live/accounts.py cleanup vpmfdpfyziyjyicebbcc
```

If a run stops before its last step, the test player may still have a test membership: run
`node tests/live/stripe_live.cjs /tmp/live.json vpmfdpfyziyjyicebbcc cancel-membership` before cleanup.

`scripts/supabase_sql.py <ref> file.sql` (or `-c "sql"`) runs SQL on the project through the Management API.

## What is deployed (project `vpmfdpfyziyjyicebbcc`, Dec 12 2026)

| Piece | State |
|---|---|
| Database | `001_schema.sql`, `002_payment_fixes.sql`, `003_admin.sql`, `004_refund_left.sql` and `seed.sql` applied (recorded in `supabase_migrations.schema_migrations`). 24 practices, Tue Dec 15 2026 to Thu Mar 4 2027. |
| Settings | Drop-in $15, signups open 14 days ahead, full refund until 24 hours before, 50% until 3 hours before, 28 field and 4 goalie spots. Plans: Monthly $60, Quarterly $165, Annual $600, 8 practices a month each. Tiers: Drop In, Member, Comp, Blocked. Code of conduct version 1 links to the team's Google Doc. |
| Cron | `expire-holds` every 5 minutes (pg_cron). |
| Edge Functions | All six deployed. `stripe-webhook` has Supabase's JWT check off; the other five require a signed-in user. |
| Secrets | `SITE_URL=https://signup.tsunamipolo.org`. Stripe sends payers back to the page they started from when that is the live site or a local copy (`http://localhost` or `http://127.0.0.1`, any port), and to `SITE_URL` otherwise (`_shared/return_url.ts`). `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are set. |
| Auth | Email and password on, Google off. Confirm email on, minimum password length 10, secure password change on (Dec 13). Authenticator-app two-step (TOTP) on, and a user with one is signed out if they do not enter the code within 15 minutes. Site URL is `https://signup.tsunamipolo.org`; redirect URLs allow it and `http://localhost:8080` (plus `127.0.0.1:8080`) for local testing. Supabase's built-in email sender is still in use. |
| Site | `site/config.js` has the project's public anon key, and `siteUrl` is `https://signup.tsunamipolo.org` (the local address when run on localhost). `.github/workflows/pages.yml` publishes `site/` to GitHub Pages on pushes to `main` that touch `site/`. **Live at https://signup.tsunamipolo.org** since Dec 12 2026, with HTTPS enforced (step 3); `jeinersm.github.io/tsunami` redirects there. Not linked from tsunamipolo.org's menu yet. |

To try it now: open https://signup.tsunamipolo.org, or run it locally with `cd site && python3 -m http.server 8080`
and open http://localhost:8080. Paying needs the Stripe
steps below.

## Remaining setup

Do all of this in **Stripe test mode** first. Never commit a Stripe key or the Supabase service-role key, and never
paste one into a chat: secrets go only in the Supabase dashboard.

1. **Stripe (test mode).** In the Stripe dashboard with Test mode on:
   - Developers, API keys: copy the secret key (`sk_test_...`).
   - Developers, Webhooks: add an endpoint `https://vpmfdpfyziyjyicebbcc.supabase.co/functions/v1/stripe-webhook` for
     `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`,
     `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`,
     `charge.refunded` (8 events; `invoice.payment_failed` was added Dec 13 for failed renewals).
     Copy its signing secret (`whsec_...`).
   - Settings, Billing, Customer portal: turn it on and allow cancelling subscriptions.
   - Settings, Customer emails: turn on receipts for successful payments and refunds.
2. **Supabase secrets.** Dashboard, Edge Functions, Secrets: add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
   No redeploy is needed. (CLI alternative: `supabase secrets set STRIPE_SECRET_KEY=... STRIPE_WEBHOOK_SECRET=...`.)
   A live key (`sk_live_...`) is refused until you also set `STRIPE_ALLOW_LIVE=true`, so going live is a deliberate step.
3. **Hosting (GitHub Pages). Done Dec 12 2026, except the menu link, which waits for launch.** tsunamipolo.org is a WordPress.com site
   (Premium plan) and stays as it is; the app is served at https://signup.tsunamipolo.org. The domain is registered at
   WordPress.com and its DNS is managed there (`my.wordpress.com/domains/tsunamipolo.org/dns`).
   - Repo Settings, Pages: Source **GitHub Actions**, custom domain `signup.tsunamipolo.org`, DNS check passed,
     **Enforce HTTPS** on (http redirects to https). The "Deploy site to GitHub Pages" workflow publishes `site/` from
     `main` (on pushes that touch `site/`, or by hand from the Actions tab). The default address,
     `https://jeinersm.github.io/tsunami/`, now redirects to the custom domain.
   - tsunamipolo.org is a verified Pages domain on the jeinersm GitHub account (profile Settings, Pages), so no one
     else's GitHub Pages can use a tsunamipolo.org subdomain.
   - DNS records added at WordPress.com, both TTL 3600: CNAME `signup` → `jeinersm.github.io`, and TXT
     `_github-pages-challenge-jeinersm` with GitHub's verification code. Keep both. The existing records (Google MX and
     verification TXT, `www`, `_domainconnect`) were left alone.
   - `siteUrl` in `site/config.js`, Authentication, URL Configuration (Site URL and redirect URLs), and the `SITE_URL`
     secret all point at `https://signup.tsunamipolo.org`.
   - **Left, at launch:** the menu link. Appearance, Editor, Navigation, menu "Navigation" (the header). On the New
     Players dropdown, ⋮, Add submenu link: "Practice signup", `https://signup.tsunamipolo.org`; then ⋮, Move up once so
     it follows Join Tsunami; Save.
4. **Email.** Supabase's built-in sender is rate-limited and meant for testing only. Before players sign up, add custom
   SMTP (Authentication, Emails, SMTP settings) with a sender on the team's domain, for confirmation and password emails.
   **Sign-in settings** (Authentication, Sign In / Providers, and Authentication, Multi-Factor). Checked and set Dec 13 2026:
   - Email: Confirm email **on**; Minimum password length **10** (the site asks for 10: `MIN_PASSWORD` in
     `site/app.js`); Secure password change **on** (changing a password on the Account page then needs a sign-in in
     the last 24 hours; the page tells players to sign out and in again).
   - Multi-Factor: TOTP (App Authenticator) enroll and verify **on**. Coach tools depend on it. "Limit duration of
     AAL1 sessions" **on**: someone with an authenticator app who does not enter the code within 15 minutes of
     signing in is signed out. SMS codes need the Pro plan and an SMS provider.
   - URL Configuration: Site URL `https://signup.tsunamipolo.org`; redirect URLs only that and the localhost testing
     addresses above (with `/**` for paths on those hosts), no other hosts.
   - Leaked-password protection (refuses passwords found in breaches) needs the Pro plan; turn it on if you upgrade.
5. **First coach. Done Dec 12: James.** For a fresh project: create your account on the site, then in the SQL editor:
   `update public.profiles set role = 'coach' where email = 'you@example.com';`
   Sign out and in again, open Coach tools and set up two-step sign-in. After that, coaches promote others from Coach
   tools, Members (only accounts whose email is confirmed). The code of conduct links to the team's Google Doc:
   make sure that doc is shared as "Anyone with the link can view", or players cannot open it.
6. **Test in test mode before any live key.** Card `4242 4242 4242 4242`, any future date, any CVC. Everything in this
   list was run with real Stripe test payments on Dec 13 2026 (`tests/live/stripe_live.cjs`, all passed); repeat it
   by hand on the hosted site before going live.
   - Pay for a drop-in; check the spot confirms and the receipt shows under Account.
   - Cancel more than 24 hours before; check the full refund appears in Stripe and in payment history. Cancel another
     between 24 and 3 hours before; check 50% comes back.
   - Refund part of a payment from Coach tools, Payments; check Stripe and the Partly refunded filter.
   - Fill a practice (set Field spots to 1), join the waitlist with a second account, cancel the first; check the
     "A spot opened" banner and pay.
   - Let a hold expire without paying, then pay in an old Checkout tab after someone else took the spot; check the
     automatic refund.
   - Buy a membership; check practices confirm without payment and "N of 8 used this month" counts; cancel it in
     Manage billing.
   - Cancel a practice from Coach tools; check every card payment is refunded.
   - Add a paid event; pay for it as a member (memberships do not cover events) and check the "No refunds" option.
   - Decline card `4000 0000 0000 0002`; check nothing is booked.
   - After a practice has started: in Coach tools, Add player. Choose "They owe it" and pay from the player's Pay link;
     then, with a player who turned on Coach charges on their Account page and has paid once by card, choose "Charge
     their saved card now".
7. **Go live** only when James says so: live secret key and a live-mode webhook secret, `STRIPE_ALLOW_LIVE=true`,
   and `stripeMode: "live"` in `site/config.js`.

Setting up a fresh Supabase project instead: run every file in `supabase/migrations/` in order (`001` to `017`)
and then `seed.sql` in the SQL
editor (or `supabase link` then `supabase db push`), enable `pg_cron` and run
`select cron.schedule('expire-holds','*/5 * * * *','select public.expire_holds()');`, then `supabase functions deploy`
(`supabase/config.toml` turns off the JWT check for `stripe-webhook` only), and set the public anon key in `site/config.js`.

## What has been verified, and what has not

Verified locally (Postgres 16, Deno 2.9, Chromium):
- All database rules: 425 checks in `tests/db_test.sql` (Dec 13), including TeamUp's rules, the TeamUp import, failed
  renewals, discount codes, coach add and charge after a session, security (two-step coaches, kept records), tiers, comp and blocked players, early access,
  invites, events, the three refund windows, price lock, agreements and versions, receipts and payment statuses,
  coach refunds and member stats. Four rules were broken on purpose and the tests caught each one.
- The webhook logic against the real database (Stripe faked): payment confirms a spot; a retried webhook changes nothing;
  a late payment on a full practice is refunded automatically (with and without the cron having run); a second
  payment for one spot is refunded; a failed refund returns 500 so Stripe retries; forged signatures are rejected;
  memberships, membership invoices and dashboard refunds are recorded; a cancel in the late window refunds 50%; a
  coach's partial refund can be retried without refunding twice and cannot refund more than was paid.
- All functions type-check; 41 function tests pass, including a coach charging a saved card (declined, needs the
  player's bank, already charged before a timeout, settled meanwhile and refunded). The site's flows in a browser (184
  checks), and that every call it makes matches the schema and is allowed for signed-in users.

Verified on the real project (`tests/live/site_live.cjs`, 29 checks, also passed on the hosted site Dec 13; test accounts
and event deleted afterwards):
- Email sign-in; the live schedule, $15 price and MLK address; tapping Field holds the spot in the database and reaches
  the payment step; giving up a hold through `cancel-signup`; a membership confirms a goalie spot with no payment and
  shows "1 of 8 practices used"; cancelling it; row-level security (a player sees only their own signups and profile);
  agreements recorded with their version; the coach's Practices, Members (with live counts), Payments and Setup tabs;
  a coach sets a player to Comp and that player is then confirmed for free; a coach adds an invite-only $85 event and
  a player is told it is invite only. Signed-in users can call only the player and coach database functions (each
  coach function checks the caller is a coach); visitors who are not signed in can call none. Also: every function answers CORS preflight, rejects calls without a signed-in user, and the
  webhook refuses unsigned requests. The `expire-holds` cron job runs every 5 minutes and succeeds.

Verified with real Stripe test-mode payments on the real project (`tests/live/stripe_live.cjs`, Dec 13 2026, 39 checks,
all passed on the hosted site, https://signup.tsunamipolo.org; test accounts and practices deleted afterwards). Stripe's hosted Checkout, Stripe's own webhook delivery
(the endpoint is on Stripe API version 2020-08-27) and the deployed functions, with nothing faked:
- Paying $15 confirms the spot; the payment shows a receipt number and Stripe's receipt link.
- Cancelling more than 24 hours before refunds $15 in Stripe, recorded once (the `charge.refunded` webhook does not
  record it again). Cancelling 10 hours before refunds $7.50, counts as a late cancel, and shows Partly refunded.
- A coach refunds $5 from Coach tools, Payments: the spot stays. The player then cancels in time and gets the $10 left,
  not $15. (This run found the bug fixed in `004_refund_left.sql`.)
- A declined card (`4000 0000 0000 0002`) books nothing; the held spot can be given up.
- Waitlist: when a spot opens, the "A spot opened" banner's Pay button takes the player through Checkout and confirms.
- A coach cancels a practice; the player's $15 is refunded in full.
- An unpaid hold expires, someone else takes the only spot, then the old Checkout tab is paid: the player is told,
  the spot is not taken, the practice is not overbooked, and Stripe refunds the payment automatically, once.
- Buying a Monthly membership through Checkout by ACH bank debit (Stripe's test bank) makes it active, records the $60
  invoice with a receipt number, and covers a practice with no payment; Manage billing opens Stripe's billing portal, where cancelling reaches the
  database (the portal is set to cancel at the end of the period).
- A member signs up for a $25 event: the membership does not cover it, so they pay in Checkout, which names the event.
  Cancelling in time refunds the $25. A "No refunds" event shows the tag, the cancel dialog says there is no refund,
  and cancelling frees the spot with nothing refunded in Stripe.
- Dec 13, run on the real project with the site served locally: a coach makes a discount code, the player adds it,
  a drop-in and a Monthly membership are half price in Stripe, and turning the code off sets the subscription to end
  (12 checks). A player turns on Coach charges and pays once (Checkout saves the card for off-session use); a coach adds
  them to a session that already started and charges the saved card off-session; a second added session is paid from
  the Pay link after it ended (8 checks).
- Practice and event Checkout offers cards only (Apple Pay and Google Pay ride on cards): no Link, whose "Bank" choice
  is ACH, and no Cash App Pay, Klarna or Amazon Pay. Membership Checkout offers ACH bank debit and cards; if a Stripe
  account has no ACH, it falls back to cards instead of failing.

Not run yet:
- Real ACH timing: Stripe's test bank settles at once, but a live ACH payment takes about 4 business days and can fail
  later (a failed ACH payment costs $4). Failed ACH and card renewals are not tested yet (see the failed-renewals plan).
- Apple Pay and Google Pay, receipt emails (Stripe does not email receipts in test mode), and membership renewals.
- Failed renewals and a declined or bank-confirmed coach charge with real Stripe: tested with Stripe faked only.
- Emails to players: queued in the outbox (promotions, owed payments, membership reminders, failed payments, codes
  ending) but none are sent until email is set up.
- Google sign-in, and confirmation and password-reset emails.

## Open questions for James

- **Privacy policy**: do you want players to agree to one? If so, its text or link. (The code of conduct is set: a
  link to the team's Google Doc. 50% back between 24 and 3 hours is confirmed. Comp does not make events free: confirmed.)
- **Tiers**: Drop In, Member, Comp and Blocked exist. Add others (for example Student or Coach) once you decide.
- **Going live with Stripe**: when, and who sets the live keys (step 7). Test mode is connected and tested.
- **Payment methods**: practices and events take cards only; memberships take ACH and cards (decided Dec 12).
- **Google sign-in**: keep it or not (needs a Google OAuth client).
- **Email sender** for sign-up and password emails (custom SMTP, step 4). Messages to players use Google Groups for
  now; a built-in email feature can come later.
- **Saturdays at CCSF** are intermittent, so none are seeded; coaches add them in Coach tools (CCSF is in the pool list).
- **TeamUp migration**: James will export TeamUp data at switch-over. Plan: import it privately (never into this public
  repo), let each player connect their new account to their TeamUp history, and carry over remaining memberships and
  session credits (a coach-set tier with an end date can carry a membership over without charging again). The import
  needs the export's column headers and the kinds of passes TeamUp sold, to map them.
