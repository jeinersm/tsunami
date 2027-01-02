# Deployment and launch setup

What is deployed, how to set up Stripe, secrets, hosting, email and sign-in, the test-mode checklist and going live.
Moved from README.md on Dec 22, 2026. The table below is mostly as of Dec 18, 2026. For the database as it is now, read
`supabase/schema.sql`, and for its scheduled jobs, `scripts/restore_extras.sql`.

## What is deployed (project `vpmfdpfyziyjyicebbcc`, Dec 18 2026)

| Piece | State |
|---|---|
| Database | Supabase has applied the scheduling and TeamUp payment updates listed above, staff added by email (20261218022434, applied Dec 18), and the pack only while a bootcamp is scheduled (20261218023554, applied Dec 18). Practice limits (20261219011511), refunds owed (20261219011538), one membership Checkout with reserved pack refunds (20261219021304) and late refund failures (20261219024344) were applied on Dec 18, Pacific. The prior migration ledger covers 001–038 (038, faster TeamUp tab, applied Dec 16; 037, Olympic Club name, applied Dec 16; 036, TeamUp names, applied Dec 16; 035, no marketing question, applied Dec 16; 034, attendance by session, applied Dec 16; 033, TeamUp sessions in the Members counts, applied Dec 16; 032, TeamUp emails that aren't addresses, applied Dec 16; 031, TeamUp's new report layouts, applied Dec 16; 030, merging TeamUp records, applied Dec 16; 029, the public schedule, applied Dec 16; 028, the per-member lock, applied Dec 15 after the bug audit; PR #6's 023–026 and the held-spot fix 027 applied Dec 15 2026, with all ten Edge Functions redeployed and the site published from the same commit; every function and access rule on the project matches the tested build). The supported CLI repair recorded `005`–`016` and the previously applied `018` after their schema effects were checked; a dry run identified only `017_security.sql`, which was then applied to production using `db push --include-all`. Live checks confirm `is_coach()` requires JWT `aal2`; coach promotion requires confirmed email and preserves the last coach; payment and agreement records are protected from account deletion; practice/TeamUp deletion and cancellation guards are installed; and agreement URLs require HTTPS. Authenticated users still cannot update `profiles.code_of_conduct_at` (`has_column_privilege` is false). 24 practices, Tue Dec 15 2026 to Thu Mar 4 2027; Dec 24 and Dec 31 are canceled for the holidays. |
| Settings | Drop-in $15, Olympic Club $20. Signups open 7 days ahead. Full refund until 2 hours before, none after. Unpaid holds last 35 minutes, waitlist claims 30 (15 in the last 3 hours, first to claim in the last 30 minutes). A member is promoted automatically more than 3 hours before. Quiet hours 8 PM to 9 AM. 28 field and 4 goalie spots. Plans: Monthly $60, Quarterly $165 and Annual $600 (one payment), each 8 practices a month, practices only; Complimentary, which only coaches assign (unlimited practices, Olympic Club and bootcamps). Agreements: code of conduct and USA Water Polo, version 1 each. |
| Cron | `expire-holds` every minute; `practice-reminders` and `club-news` every 5 minutes; `push-alerts` and `email-send` every minute; `refund-retry` hourly at :41; `membership-reminders` daily at 17:17 UTC; `call-for-goalies` every 15 minutes; `host-questions` daily at 18:11 UTC; `tournament-payments` daily at 17:07 UTC (9:07 AM PST); `app-health` every 5 minutes; `old-records-retention` daily at 11:47 UTC; `money-check` daily at 11:23 UTC (3:23 AM PST), through `pg_net`, with the project address and token in Vault (`project_url`, `money_check_token`); `cases-to-claude` every 5 minutes, which does nothing until [it is set up](claude-cases.md) (`case_task_url`, `case_task_token` in Vault). |
| Edge Functions | All nineteen are deployed (two-step sign-in is checked in `_shared/claims.ts`). `stripe-webhook` (Stripe signs it) and `money-check`, `send-push`, `send-email` and `send-refunds` (the cron token or an admin), `teamup-copy` (the cron token) and `calendar` (the private key in its address) have Supabase's JWT check off; the other twelve require a signed-in user. |
| Secrets | `SITE_URL=https://app.tsunamipolo.org`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (test mode), `MONEY_CHECK_TOKEN` (the same value as Vault's `money_check_token`). Stripe sends payers back to the page they started from when that is the live site or a local copy (`http://localhost` or `http://127.0.0.1`, any port), and to `SITE_URL` otherwise (`_shared/return_url.ts`). |
| Auth | Email and password on, Google off. Confirm email on, minimum password length 10, secure password change on (Dec 13). Authenticator-app two-step (TOTP) on, and a user with one is signed out if they do not enter the code within 15 minutes. Site URL is `https://app.tsunamipolo.org`; redirect URLs allow it and `http://localhost:8080` (plus `127.0.0.1:8080`) for local testing. Sign-up and password emails go through custom SMTP: the club's Gmail account (`smtp.gmail.com`, a Google app password), set Dec 2026; see step 4. |
| Site | `site/config.js` has the project's public anon key, and `siteUrl` is `https://app.tsunamipolo.org` (the local address when run on localhost). `.github/workflows/pages.yml` targets Cloudflare Pages and `site/_headers` sets browser security headers. GitHub Actions secrets are configured; workflow run 16 succeeded at commit `58bb277` after the GitHub Actions secret was updated. The `pages.dev` signup page loads with HTTP 200 and expected security headers. On Dec 14, both Google and Cloudflare DNS returned `sf-tsunami-signup.pages.dev` for the `signup` CNAME. The live signup URL returned HTTP 200 through Cloudflare with the expected headers. The WordPress root returned HTTP 200; Google Workspace MX still points to `smtp.google.com`, though mail delivery was not tested. See step 3. |
| Plan | Free. James does not plan to upgrade. Free-plan pause and backup limits are documented in step 4b. |

To try it without touching the live app, see
[the maintainer guide](maintainer-guide.md#look-at-the-app-without-touching-the-live-one).

## Deploying migrations and functions

`.github/workflows/deploy.yml` runs when a merge to `main` changes a migration, an Edge Function or
`supabase/config.toml`, or by hand from Actions, **Deploy to production**.

1. It waits for the full test suite, which every merge to `main` runs once (`tested.yml`; the site publish waits for the
   same run). The run's summary lists the migrations it would apply.
2. If the tests pass, it goes straight on. Nothing waits for an approval, migrations included: James's OK to merge is
   the go-ahead (James, Dec 23). So a pull request with a migration must say so when asking him to merge.
3. Staging gets the same migrations and functions, alongside the tests (see [Staging](#staging)). If that fails,
   production isn't touched.
4. It applies the new migrations to production, each in one transaction and recorded under its file's version, then
   redeploys the functions whose code changed, then checks that production has everything.
5. It starts the site publish from the tip of `main`.

If a merge changes the site as well, the site's own publish run usually ends early without publishing, because production
isn't ready yet. Its notice says so, and the deploy starts it again. It fails only if something else is wrong, or if no
deploy is running to bring what is missing.

- **The tests failed:** re-run the failed jobs in the commit's **Tests** run, then the failed job here.
- **A migration fails:** that migration is rolled back and the run stops; earlier ones stay applied. Fix it in a new
  pull request.
- **A later step fails:** re-run the failed job. What is already in place is skipped.
- **Staging fails:** open its log. If staging is only paused, press **Resume project** in Supabase and re-run the failed
  jobs. If a fix can't wait, start **Deploy to production** by hand with **Skip staging** ticked.
- **"main has moved on":** use the newest run instead.
- **"inserted before the last migration":** a migration with an earlier timestamp merged after a later one was applied.
  Rename it with a new timestamp.
- **Production has a migration `main` doesn't:** the run stops before changing anything. Don't apply migrations by hand;
  merge the pull request.

It uses one GitHub environment, `prod`, for `main` only and with no reviewer. It holds the secret `SUPABASE_ACCESS_TOKEN`, a Supabase token limited to this project with Edge Functions read and write. It lasts at most a year: replace it before
it expires. Migrations use the repository secret `SUPABASE_DB_URL`, the same one the backups use.

## Staging

The test copy of the app, for testers, test payments and rehearsals: <https://staging.sf-tsunami-signup.pages.dev>. It
has its own Supabase project, "SF Tsunami Staging" (`itiytjxbshskghtlicbk`), and holds only test accounts and test
payments. Never put a production backup, member data or a live key in it.

`.github/workflows/staging.yml` keeps it up to date. The deploy runs it before production; a merge that only changes the
site publishes just the test site; and it can be started by hand from Actions, **Staging**. It never has production's
secrets: `scripts/staging_site.py` points that run's copy of the site at staging and adds the "Test site" line, and every
later step refuses a database that isn't the one the site names.

Until both of these repository secrets exist, it is skipped and deploys go straight to production:

- `STAGING_DB_PASSWORD`: staging's database password, just as Supabase shows it. The workflow builds the address.
- `STAGING_ACCESS_TOKEN`: a Supabase token limited to the staging project, with **Edge Functions** and **Edge function
  secrets**, both read and write. Replace it before it expires.

Set these up before adding the two secrets, because the run stops if the webhook has no signing secret:

1. **Stripe:** a sandbox of its own. In the shared test account, the live app would receive staging's payments too. Give it
   a webhook endpoint at `https://itiytjxbshskghtlicbk.supabase.co/functions/v1/stripe-webhook` with the events listed
   under Remaining setup, step 1. Its secret key and signing secret go in staging's Edge Function secrets as
   `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
2. **Email:** a Gmail app password of its own, in staging's `SMTP_USER` and `SMTP_PASSWORD`, and in its Authentication SMTP
   settings.
3. **Sign-in links:** Authentication, URL Configuration: the test site as Site URL, and
   `https://staging.sf-tsunami-signup.pages.dev/**` as the redirect URL.

The workflow sets the rest: `SITE_URL`, `MONEY_CHECK_TOKEN`, the Vault entries, the address in emails, and their sender
name, "TEST SF Tsunami", so that nobody takes staging's emails for the live app's. Phone alerts are off there until it
has its own VAPID keys.

## Previews of pull requests

`.github/workflows/preview.yml` publishes a pull request's `site/` at `https://pr-NUMBER.sf-tsunami-signup.pages.dev`
and links it in a comment. Each push updates it. A preview uses the live database, so what you change there is real, and
anything that needs a migration or Edge Function from the same pull request won't work in it. Sign-up and password emails
lead back to the live app. Pull requests from forks and from Dependabot don't get one.

## Keys and what uses them

Every secret the app needs, by name. The values are never in this repo. To replace one, make the new one first, put it
everywhere the table says, check that it works, and only then turn the old one off.

**GitHub** (Settings, Secrets and variables, Actions):

| Name | What it is for | When it stops working | Where a new one comes from |
|---|---|---|---|
| `SUPABASE_ACCESS_TOKEN` (in the `prod` environment) | Deploying Edge Functions to the live app | Deploys stop at "Deploy changed Edge Functions" | Supabase, Account, Access Tokens, limited to the live project. Lasts up to a year |
| `SUPABASE_DB_URL` | Applying migrations, backups, the drift check, alerts | Deploys, site publishes and backups fail | Supabase, Connect, Session pooler. It changes when the database password does |
| `BACKUP_PASSPHRASE` | Encrypting and opening backups | Backups fail. **Without it, old backups can't be opened** | Choose one, and keep the old one for as long as you keep backups made with it |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | Publishing the site, the test site and previews | The site stops updating. The one that is live stays up | Cloudflare, API Tokens |
| `STAGING_ACCESS_TOKEN`, `STAGING_DB_PASSWORD` | Updating the test site | The Staging run fails, and deploys stop there | Supabase, for the staging project. See [Staging](#staging) |
| `STAGING_MONEY_CHECK_TOKEN` | One of the Staging Canary's checks | That check is skipped or fails | Staging's Vault, `money_check_token` |

**Supabase** (Edge Functions, Secrets):

| Name | What it is for | When it stops working |
|---|---|---|
| `STRIPE_SECRET_KEY` | Payments and refunds | Nobody can pay |
| `STRIPE_WEBHOOK_SECRET` | Checking that a message is from Stripe | People pay and don't get their spot until it is fixed. Stripe keeps trying for a while |
| `STRIPE_ALLOW_LIVE` | Allows a live key. Leave it out until launch | |
| `SMTP_USER`, `SMTP_PASSWORD` | Sending the app's emails | Emails wait, up to 2 days. The same password is also in Authentication, SMTP settings, for sign-up emails |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Phone alerts | Alerts stop. Don't replace the pair unless it leaked: everyone would have to turn alerts on again |
| `MONEY_CHECK_TOKEN` | Lets the scheduled jobs call Edge Functions | Emails, alerts and refund retries wait. The same value is in Vault as `money_check_token` |
| `SITE_URL` | Where Stripe sends people back to | |
| `TEAMUP_API_TOKEN` | Copying practices and signups from TeamUp (`teamup-copy`), and booking there for players (`teamup-signup`) | The copy stops and Setup says why, and players are sent to TeamUp's page. Make a new one in TeamUp: Settings, Integrations, API Integration, M2M Tokens. It has an end date |

Optional ones are `EMAIL_FROM_NAME`, `EMAIL_REPLY_TO`, `SMTP_HOST` and `SMTP_PORT`; `RESEND_API_KEY` and `EMAIL_FROM`, to
send email through Resend instead of Gmail; and a token of its own for each scheduled worker, listed at the end of this page.

The keys in `site/config.js` are meant to be public.

## Nightly drift check

Every night at about 4:30 AM Pacific, `.github/workflows/drift.yml` builds a database from the migrations and compares
it with production: tables, columns, constraints, indexes, triggers, policies, functions, access and scheduled jobs
(`scripts/schema_drift.py`). It reads production without changing it, and reads no member data. Start one by hand from
Actions, **Database drift check**. Checking **staging** there checks staging instead, with an issue of its own, which is
how to try the check out.

If they differ, the run fails and opens the issue "Production's database doesn't match main", or updates the one that is
open. It names each difference but not its content, because issues here are public. The issue closes itself after a night
with no differences. A failed run with no issue means it couldn't check: read its log.

- **Differs / Only in production:** someone changed production by hand, or Supabase did. Keep the change by writing it
  as a migration, or undo it with a migration. Don't fix it by hand.
- **Missing in production:** something was dropped by hand. Put it back with a migration.
- **Merged but not in production yet:** not a difference, but its Deploy to production run is still going or failed.
  Look at that run.
- **A scheduled job:** the expected list is in `scripts/restore_extras.sql`. A migration that adds or changes a job
  must change it there too.
- **"Production runs Postgres ...":** Supabase upgraded the database. Raise the Postgres image in `drift.yml` to match.

## Combining the migrations

`scripts/combine_migrations.py` turns every migration into one file that builds the same database, so a new project and
every test run load one file. It compares the two databases object by object, along with the rows the migrations add, and
stops if anything differs. The combined file takes the version of the newest migration it replaces. A database that has
them all therefore counts it as applied, and the deploy can never run it there.

The one thing to change on a live database is Supabase's list of applied migrations, which still has the old versions.
`scripts/combined_history.sql` (written by the script) shortens it. It touches nothing else, refuses a list that isn't
exactly the one combined, and keeps the old list in `supabase_migrations.before_combining_<version>`. Until the list and
`main` match, deploys stop before changing anything, in either order.

1. Merge or hold every other pull request with a migration. On a branch from the newest `main`, run
   `python3 scripts/combine_migrations.py --replace`, then the test suites, and open the pull request.
2. Check that last night's backup and drift check passed, and that no Deploy to production run is going.
3. Run `scripts/combined_history.sql` in staging's SQL editor. It ends with one row, the combined version.
4. Run it in production's SQL editor. Then merge the pull request straight away. Its Deploy to production run should
   list no migrations to apply and pass.
5. Start **Database drift check** by hand, for staging and then for production. Each should find no differences. That
   compares the real database with one built from the combined file.

If step 3 or 4 stops with "Nothing was changed", a migration was deployed after the file was made: go back to step 1. To
undo, run the lines at the end of `combined_history.sql` on both databases and revert the pull request.

A backup made before step 4 still holds the full list. After restoring one, run `combined_history.sql` on the restored
database before the next deploy.

## Alerts

Two checks watch the app:

- **Every 5 minutes, from the database** (`check_app_health`, scheduled job `app-health`). Admins get an email, and a
  notification if they turned those on under Account, when a problem starts, and an email when it is over. The site and
  the functions must fail twice in a row first, so an alert comes 5 to 15 minutes after they stop.
- **From GitHub** (`.github/workflows/alerts.yml`), for what the database can't report: Supabase down or paused, the
  5-minute check stopped, or a failed backup or drift check. It opens the issue "Something in the app needs a look",
  which GitHub emails to James, and closes it when all is well. GitHub starts scheduled runs late, sometimes by hours. To
  look right away, start **Alerts** by hand from Actions.

What to do for each is in [runbook.md](runbook.md).

## Remaining setup

Do all of this in **Stripe test mode** first. Never commit a Stripe key or the Supabase service-role key, and never
paste one into a chat: secrets go only in the Supabase dashboard.

1. **Stripe (test mode).** In the Stripe dashboard with Test mode on:
   - Developers, API keys: copy the secret key (`sk_test_...`).
   - Developers, Webhooks: add an endpoint `https://vpmfdpfyziyjyicebbcc.supabase.co/functions/v1/stripe-webhook` for
     `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `customer.subscription.created`,
     `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`,
     `charge.refunded`, `refund.failed`, `refund.updated`,
     `charge.dispute.created`, `charge.dispute.closed` (13 events). On an existing endpoint, add the ones it lacks and
     verify that all 13 events are selected. Leave its API version as Stripe sets it: the handler reads both the
     older and the 2025-03-31 event shapes, and the functions call Stripe at the version pinned in `_shared/lib.ts`.
     Copy its signing secret (`whsec_...`).
   - Settings, Billing, Customer portal: turn it on and allow canceling subscriptions.
   - Settings, Customer emails: turn on receipts for successful payments and refunds.
2. **Supabase secrets.** Dashboard, Edge Functions, Secrets: add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
   No redeploy is needed. (CLI alternative: `supabase secrets set STRIPE_SECRET_KEY=... STRIPE_WEBHOOK_SECRET=...`.)
   A live key (`sk_live_...`) is refused until you also set `STRIPE_ALLOW_LIVE=true`, so going live is a deliberate step.
3. **Hosting (Cloudflare Pages migration).** The Pages deployment and custom-host request are verified. The `signup`
   CNAME was changed after the complete DNS inventory was backed up. On Dec 14, Google and Cloudflare DNS both returned
   the Pages target; other DNS caches may retain the previous value briefly.
   - The Cloudflare Pages project `sf-tsunami-signup` uses production branch `main`. Both GitHub Actions secrets are
     configured, and the existing deployment workflow succeeded (run 16, after the secret update). The site loads at
     `https://sf-tsunami-signup.pages.dev`. Its response headers were checked: CSP includes `frame-ancestors 'none'`,
     and the response includes `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, Referrer-Policy and
     Permissions-Policy.
   - The Pages project now has `signup.tsunamipolo.org` associated. WordPress.com confirmed that only the existing
     `CNAME signup` was changed from `jeinersm.github.io` to `sf-tsunami-signup.pages.dev`. The apex A and NS rows,
     `www`, Google Workspace MX (`smtp.google.com`, priority 1), `_domainconnect`, GitHub Pages verification TXT, and
     Google verification TXT were retained. No nameserver change was made.
   - A complete local DNS backup is kept privately by James (mode 600; do not commit;
     it includes public verification TXT values). The hidden WordPress-managed apex A records resolve publicly to
     `192.0.78.24` and `192.0.78.25`; authoritative nameservers resolve to `ns1.wordpress.com`, `ns2.wordpress.com`,
     and `ns3.wordpress.com`.
   - Cloudflare reports the custom domain, DNS verification and HTTP validation as active. On Dec 14, Cloudflare and
     Google DNS both returned the new CNAME (`sf-tsunami-signup.pages.dev`). A direct request to
     `https://signup.tsunamipolo.org/` returned HTTP 200
     from Cloudflare with CSP `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
     Referrer-Policy and Permissions-Policy. Other DNS caches may retain the previous CNAME briefly. The WordPress root
     site returned HTTP 200 and the MX record still points to `smtp.google.com`; actual Google
     Workspace email delivery was not tested. Cloudflare supports subdomains via an external DNS CNAME
     after the custom domain is associated; see [Cloudflare Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/).
   - `site/_headers` configures `frame-ancestors 'none'`, `X-Frame-Options: DENY`, and other browser security headers.
     These were confirmed on both the `pages.dev` deployment and the live custom-host response; the existing CSP meta
     tag remains as an additional policy.
   - `siteUrl` in `site/config.js`, Authentication, URL Configuration (Site URL and redirect URLs), and the `SITE_URL`
     secret must continue to point at `https://app.tsunamipolo.org`.
   - **The old address, `signup.tsunamipolo.org`,** stays on the same Pages project, with its CNAME. Browsers that open it
     go to the same page on the new one (`movedFrom` in `site/config.js`); an app installed from it
     keeps working and says to install again. Keep both records: links in emails already sent use it.
   - Read `PRIVACY_POLICY_DRAFT.md` and approve the wording. Then publish it as an optional privacy policy in Club tools, Setup, Agreements.
   - **Left, at launch:** the menu link. Appearance, Editor, Navigation, menu "Navigation" (the header). On the New
     Players dropdown, ⋮, Add submenu link: "Practice signup", `https://app.tsunamipolo.org`; then ⋮, Move up once so
     it follows Join Tsunami; Save.
4. **Email.** Sign-up confirmation and password emails use custom SMTP (Authentication, Emails, SMTP settings):
   host `smtp.gmail.com`, sent from the club's Gmail account with a Google app password. A Gmail account sends about
   500 emails a day, and if its password changes or 2-Step Verification is turned off the app password stops working
   and these emails stop. The password-reset email template is `supabase/templates/password-recovery.html` (a code,
   not a one-time link, so mail scanners cannot use it up).
   Emails to players (waitlist spots, Pay links, membership reminders, failed payments, codes ending) are queued in
   `email_outbox`; the `email-send` cron job wakes `send-email` once a minute when some are waiting, using the Vault
   entries `project_url` and `send_email_token`, with `money_check_token` as a fallback. It sends through the same Gmail account: set the Edge Function
   secrets `SMTP_USER` (the Gmail address) and `SMTP_PASSWORD` (an app password; the one Supabase Auth uses works,
   or make a separate one so either can be revoked alone). Optional: `EMAIL_FROM_NAME` (default SF Tsunami),
   `EMAIL_REPLY_TO`, `SMTP_HOST`/`SMTP_PORT` (default `smtp.gmail.com`, 465; Edge Functions cannot reach ports 25 or
   587). Until both are set nothing is sent and the emails wait (up to 2 days). The database gives up an email not
   sent within 2 days, sends at most 400 in 24 hours (leaving room for sign-up emails), and tries each up to 5 times.
   DNS for `tsunamipolo.org` (WordPress.com) has SPF `v=spf1 include:_spf.google.com ~all` and DMARC
   `v=DMARC1; p=none;` for the club's Workspace mail (added Dec 21); DKIM needs a key from Google Admin.
   **Sign-in settings** (Authentication, Sign In / Providers, and Authentication, Multi-Factor). Checked and set Dec 13 2026:
   - Email: Confirm email **on**; Minimum password length **10** (the site asks for 10: `MIN_PASSWORD` in
     `site/app.js`); Password requirements **Lowercase, uppercase letters and digits** (set Dec 22; the site asks for
     the same, in `site/password.js`);
     Secure password change **on** (changing a password on the Account page then needs a sign-in in
     the last 24 hours; the page tells players to sign out and in again).
   - Multi-Factor: TOTP (App Authenticator) enroll and verify **on**. Club tools depend on it. "Limit duration of
     AAL1 sessions" **on**: someone with an authenticator app who does not enter the code within 15 minutes of
     signing in is signed out. SMS codes need the Pro plan and an SMS provider.
   - URL Configuration: Site URL `https://app.tsunamipolo.org`; redirect URLs only that,
     `https://signup.tsunamipolo.org` (the old address) and the localhost testing addresses above (with `/**` for paths
     on those hosts), no other hosts.
4b. **Nightly backup (needed on the Free plan).** Add the two GitHub secrets in "Backups" below, then run the
   workflow once by hand. James decided Dec 15 to stay on the Free plan: it keeps no backups, pauses a project after a
   quiet week, and has no leaked-password check. So `site/password.js` refuses leaked passwords itself, on sign-up,
   password change and reset: it sends HaveIBeenPwned's range API the first 5 characters of the password's SHA-1 and
   nothing else, and allows the password if the list can't be reached. A request made straight to Supabase skips that
   check; the minimum length and the lowercase, uppercase and digit rule are still enforced by Supabase.
4c. **Notifications.** Web Push is enabled on the signup site. Players opt in under **Account → Notifications**.
   On iPhone or iPad, open the app from the Home Screen before turning on notifications (iOS or iPadOS 16.4 or later).
   The public VAPID key is in `site/config.js`. The private key, public key and subject are in Supabase Edge Function
   secrets as `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, and `VAPID_SUBJECT`. Keep the current pair for existing subscriptions.
   The `push-alerts` cron job calls `send-push` once a minute when alerts are waiting, using the existing Vault entries
   `project_url` and `money_check_token`.
5. **First coach. Done Dec 12: James.** For a fresh project: create your account on the site, then in the SQL editor:
   `update public.profiles set role = 'coach' where email = 'you@example.com';`
   Sign out and in again, open Club tools and set up two-step sign-in. After that, coaches promote others from Coach
   tools, Members (only accounts whose email is confirmed). The code of conduct links to the team's Google Doc:
   make sure that doc is shared as "Anyone with the link can view", or players cannot open it.
6. **Test in test mode before any live key.** Card `4242 4242 4242 4242`, any future date, any CVC. Everything in this
   list was run with real Stripe test payments on Dec 13 2026 (`tests/live/stripe_live.cjs`, all passed); repeat it
   by hand on the hosted site before going live.
   - Pay for a drop-in; check the spot confirms and the receipt shows under Account.
   - Cancel 2 hours or more before; check the full refund appears in Stripe and in payment history. Cancel another
     within 2 hours; check it is a late cancel with no refund (for a member, it counts against their 8 that month).
   - Refund part of a payment from Club tools, Payments; check Stripe and the Partly refunded filter.
   - Fill a practice (set Field spots to 1), join the waitlist with a second account, cancel the first; check the
     "A spot opened" banner and pay.
   - Let a hold expire without paying, then pay in an old Checkout tab after someone else took the spot; check the
     automatic refund.
   - Buy a membership; check practices confirm without payment and "N of 8 used this month" counts; cancel it in
     Manage billing.
   - Cancel a practice from Club tools; check every card payment is refunded.
   - Add a paid event; pay for it as a member (memberships do not cover events) and check the "No refunds" option.
   - Decline card `4000 0000 0000 0002`; check nothing is booked.
   - After a practice has started: in Club tools, Add player. Choose "They owe it" and pay from the player's Pay link;
     then, with a player who accepted the payment agreement and has paid once by card, choose "Charge
     their saved card now".
   Before any test-data cleanup, run the read-only inventory against staging and compare its counts with the
   intended launch dataset. Reconcile pending saved-card attempts in Stripe before running fixture cleanup.
   The cleanup removes terminal attempts for script-created player signups and stops if an unresolved attempt still
   involves a fixture account. The inventory counts pending charges and refunds, and separates carried-over and staff-granted
   entitlements from records that need review. Confirm payment mode in Stripe before selecting payment records.

   ```bash
   PGOPTIONS='-c default_transaction_read_only=on' psql -v ON_ERROR_STOP=1 \
     --file scripts/launch_test_data_inventory.sql --dbname "STAGING_SESSION_POOLER_URI"
   ```

7. **Go live** only when James says so. First clear what test mode left behind, in the production SQL editor, after
   the last test payment: `select public.clear_test_mode_data();` previews it and changes nothing, then
   `select public.clear_test_mode_data('CLEAR TEST-MODE DATA');` clears it. It removes every booking made here (TeamUp
   carry-overs stay), payments and refunds, packs, memberships bought here, Checkout and refund bookkeeping, money
   checks, unsent messages about them, and each person's Stripe customer and saved-card flag. Accounts, the schedule,
   Complimentary and TeamUp memberships, TeamUp and coach credits, and staff-added account credit stay; a TeamUp
   membership a test purchase replaced comes back. It refuses once a live Checkout is recorded. Then set the live
   secret key and a live-mode webhook secret, `STRIPE_ALLOW_LIVE=true`, and `stripeMode: "live"` in `site/config.js`.

To set up a fresh Supabase project instead, follow [README.md](../README.md#setup). For notifications, see step 4c.

After the cron token split reaches staging, configure a matching Vault and Edge Function secret for each worker.
Verify each pair on staging before configuring production. Until both sides agree, a worker can briefly reject
requests. Workers use the shared money-check token while neither side has its dedicated token configured.

| Worker | Vault secret | Edge Function secret |
| --- | --- | --- |
| Money check | `money_check_token` | `MONEY_CHECK_TOKEN` |
| Send email | `send_email_token` | `SEND_EMAIL_TOKEN` |
| Send push | `send_push_token` | `SEND_PUSH_TOKEN` |
| Send refunds | `send_refunds_token` | `SEND_REFUNDS_TOKEN` |
