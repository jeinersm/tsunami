# SF Tsunami practice signup: handoff

Goal: replace TeamUp for SF Tsunami Water Polo with a Fog-style app (https://fogwaterpolo.com/app): players click a
practice, pay through Stripe, and it confirms automatically. Owner: James (a player, not a TeamUp admin).

Stack decision: **Supabase** (Postgres, Auth, Edge Functions) + **Stripe Checkout** + a **static site** (plain HTML/JS
with supabase-js). Fog uses Supabase too, so this mirrors it.

This file is the current status and what is left. Read it first, then:

- [README.md](README.md): setup and running the tests.
- [docs/architecture.md](docs/architecture.md): how the pieces fit and where each kind of rule lives.
- [docs/business-rules.md](docs/business-rules.md): James's decisions and the rules the database encodes.
- [docs/decisions/](docs/decisions/): why it is built this way.
- [docs/history.md](docs/history.md): the migrations to Dec 25, 2026 in one line each (later ones explain themselves at
  the top of the file), and the full status log to Dec 22 (the hosted rehearsals, the TeamUp import and duplicate review,
  hosting and DNS).
- [docs/gold-star-plan.md](docs/gold-star-plan.md): the findings, what is done and what is left.

## Pick up here (December 28, 2026)

For any agent or person taking over. Several agents work on this repo at once, so check the
[open pull requests](https://github.com/jeinersm/tsunami/pulls) and their latest pushes before starting anything.

**The plan's features are built and live except game stats (D9).** Two small club tools were left out: saved practice plan
templates, and copying the newsletter into the app. Since December 26:

- **Player development (Phase 9), D1 to D8:** plays, the play editor, quizzes, skills checklist, new player guide, swim
  sets, video links, team news and the Training page. The club's plays are loaded in the live app.
- **Tournaments (Phase 8), T1 to T5:** calendar, rosters and waitlists (#185), payments (#190) and cap numbers (#192).
- **Coaching tools:** mirrored plays with a handedness cue (#187), deck timer, goalie sets and check-ins that wait for a
  signal (#193), balanced scrimmage teams (#197), and Plan for tonight (#199).
- **Club tools:** feature switches (#184), club records (#194), safety page, financial aid note and new-player drop-in
  limit (#195), practice leads and check-in radar (#198), events, volunteer shifts and outside payments (#200), and
  membership pauses, welcome back steps, introductions and tournament extras (#202).
- **Accessibility:** keyboard play editor, caps told apart without color, and screen reader names (#196).
- **Database:** the booking functions in one piece each (#191), and the allowed status changes enforced by the database,
  with a formal model (#188).
- **Fixes from a code review:** claiming a held spot, deferred revenue for early renewals, and pool closure refunds (#209);
  error messages and sign-out cleanup (#210); Pacific dates, the season recap download and tap sizes (#211); US spelling
  (#208); and `@ts-check` in 32 more files (#207).
- **Stripe failures:** admins are told when a refund fails before it settles, and a late failed-payment message no longer
  emails a member who has paid (#206).
- **Community files:** contributing, security, accessibility and conduct guides (#204). James chose no license for now and
  GitHub as the only contact.

**Next:**

1. **More fixes from the code review (#213, open):** repeated membership pauses, database lock order, and webhook and
   sign-out cleanup. James has another agent on it. Ask James before working on the same code.
2. **Launch steps:** [Left before launch](#left-before-launch).
3. **Later:** game stats (D9), and splitting the largest files (`practices-view.js`, `account.js`, `app.js`,
   `coach-setup.js`, and `tests/site/smoke.cjs`).

**Before you branch or merge:**

- `main`'s history was rewritten on December 29, 2026 (01:03 UTC): the same files under new commit ids. Never merge `main`
  into a branch cut before that. Replay the branch's own commits onto the new `main`.
- Merge migrations in timestamp order. A deploy refuses one older than the latest applied, so rename any that falls
  behind.
- The site publish repeats the speed and size checks, so a merge can pass its own checks and still not publish. After a
  merge, compare the `?v=` on the live site's scripts with the last commit on `main` that changed the site.

**How James works**

- James approves every merge, usually from a phone. Say plainly what changes, show a before and after picture, and ask
  once. Merging to `main` publishes the live site by itself and applies any migration to the live database, so say so
  when there is one.
- Keep each pull request small, and update "Done and left" in the plan in the same pull request.

## Working rules

- All signup, capacity, waitlist, membership and refund rules live in the database. Do not re-implement them in the
  browser or the Edge Functions: change the SQL with a new migration and extend `tests/db_test.sql`.
- Never edit a migration that has been applied. Commit 166672a changed `001_schema.sql` after it was applied, so its
  fixes never reached the database (019 re-applies them).
- Run `tests/db_test.sql` with `-v ON_ERROR_STOP=1` after any schema change, so a broken line stops the run.
- A new function players or visitors can call needs a line in `tests/callable_functions.txt`.
- After a migration, run `scripts/schema_snapshot.sh` and commit what it changes.
- Never commit Stripe or Supabase service keys, member data, emails or Stripe ids: the repo is public.
- Stripe stays in test mode until James says otherwise.
- Do not copy Fog Water Polo's logo or branding. This is SF Tsunami.
- Applying a migration to production, deploying functions, DNS and merging each need James's OK. Migrations and
  functions go out through `deploy.yml` straight after a merge, once the tests pass: his OK to merge is the OK to
  deploy, so say when a pull request has a migration ([docs/deployment.md](docs/deployment.md)). Never change production's database by
  hand: `drift.yml` compares it with the migrations every night and opens an issue if they differ.

## Status (Dec 28, 2026)

**Production** (project `vpmfdpfyziyjyicebbcc`, Free plan) follows `main`:
- Every migration on `main` is applied, through `20261229160000_player_lifecycle.sql`.
- All 15 Edge Functions are deployed from `main`, so the pinned Stripe API version (`2025-02-24.acacia`) is live.
- The site at https://app.tsunamipolo.org (Cloudflare Pages) serves `main`: the `?v=` on its
  scripts is the start of the commit it was built from. It publishes from `main` only
  after the tests pass and production has every migration and function.
- The nightly backup and the nightly check that production matches `main` both passed on December 28. UptimeRobot watches
  the site from outside.

**Feature switches** (Coach tools, Setup, Features) let an admin turn club tools on or off without a deploy. What each
starts as:

- **On:** safety page, financial aid note, voting members, club deadlines, check-in radar, Plan for tonight.
- **Off:** player tiers, new-player drop-in limit, pinned announcements, referee levels, club events, volunteer shifts,
  outside payments, members pausing their own membership, welcome back steps, new player introductions, tournament
  extras.

**The test site** is https://staging.sf-tsunami-signup.pages.dev, with its own Supabase project and Stripe sandbox. It
updates itself after every merge, before production does ([docs/deployment.md](docs/deployment.md)).

**Stripe** is in test mode. The test webhook endpoint and staging's both have all 13 events. Beta testers have used the site since Dec 18;
they were told test bookings and payments are cleared before launch, while their accounts stay.

**Hosted rehearsals passed** on the live site with Stripe test mode (details in [docs/history.md](docs/history.md)):
- Paying, cancelling, coach refunds, waitlist claims, late payments refunded automatically, events, discount codes,
  coach charges to a saved card, memberships by card and bank (Dec 13 to 15, `tests/live/stripe_live.cjs`).
- Monthly bought during another membership, its first charge, a coach refund, and its renewal, with a Stripe test clock
  (Dec 21).
- Annual by bank payment, failing and succeeding (Dec 21). The failure now tells the player by email, phone alert and
  a banner.
- A cancellation refund that is pending at Stripe and then succeeds (Dec 22, test card 4000 0000 0000 7726).
- Password reset by emailed code (Dec 21).

**Rehearsed on staging with its Stripe sandbox** (Dec 28):
- A refund canceled at Stripe before it settled. The app recorded the failure and sent no second refund, but admins got no
  alert. Fixed in PR 206, and staging then listed it with the $15 still owed.
- A first-charge message arriving about an hour after a later charge's. Both payments were recorded once and the
  membership kept the later end date. The later charge came from moving the billing date, as the test had no Stripe clock
  to run a natural renewal.
- A failed-payment message arriving after the payment went through. With PR 206 in place it was kept as resolved, with no
  email to the member.

**Not yet rehearsed with Stripe itself:** tournament payments, which have been tested only against the test suite's
stand-in for Stripe: see step 4 below.

**Email.** Sign-up and reset emails and the player emails (waitlist spots, Pay links, reminders, failed payments)
go through the club's Gmail account; the outbox sender has run for real. They land in spam: see Left before launch.
DNS has SPF and DMARC; DKIM waits for a key.

**Security settings** (Dec 22): passwords need 10 characters with a lowercase letter, an uppercase letter and a digit
(Supabase and the site), and the site refuses leaked passwords. Coach tools need two-step sign-in. No captcha until the
sign-in logs show a need ([docs/decisions/0009-no-captcha-yet.md](docs/decisions/0009-no-captcha-yet.md)).

**Quality work.** What is done and what is left is at the top of the
[gold star plan](docs/gold-star-plan.md#done-and-left).

## Left before launch

Each needs James, or something only James can do. In rough order:

1. **TeamUp keeps running until mid-January at the earliest** (James, Dec 27), so its Dec 29 charges go ahead there. Pick
   the switch-over date, then decide which later renewals TeamUp still bills. Coach tools, TeamUp, "Download renewal
   handoff (CSV)" lists each member's next charge and billing owner.
2. **Email out of spam.** Waiting for James to get into Google Admin, expected within days. Choose a tsunamipolo.org
   mailbox in Google Workspace and generate its DKIM key in Google Admin (Apps, Google Workspace, Gmail, Authenticate
   email); publish it at `google._domainkey`, then move the Supabase SMTP settings and the `SMTP_USER` / `SMTP_PASSWORD`
   secrets to that mailbox. Also check Supabase's email rate limit (Authentication, Rate Limits) is about 30 an hour.
3. **Nightly backups: done.** They have run every night since December 23 ([docs/backups.md](docs/backups.md)). On the
   Free plan these are the only backups.
4. **Rehearsals on real phones:**
   - The pause switch (Coach tools, Setup: pause with a note, check the banner, resume).
   - The installed app on a real iPhone and a real Android phone, with a phone alert arriving on each.
   - One paid tournament from answering In to a confirmed spot, with the test card 4242 4242 4242 4242.
5. **People:** a second admin with their own two-step sign-in, a waitlist duty owner with a backup, and five players and
   two coaches to try the main tasks on their own phones (F35 in the plan).
   - The second admin rehearses a test refund, a failed refund in Reports, and an account recovery. Both admins know how
     to remove someone's access and how to cover when the other is away.
   - Choose a backup way to reach a waitlisted player whose email or phone alert doesn't arrive. The duty owner
     rehearses it with the right player before the claim runs out.
6. **Recovery targets:** accept the longest the site may be down after a failure and how much recent data may be lost.
7. **Club approvals:**
   - **Privacy policy:** James sends it to a lawyer after January 5, 2027, and it is published only after that review. First
     add what was built since the draft was last checked: tournament rosters, payments and cap numbers, positions, coach
     certifications, referee levels, volunteer shifts, ABC certificate dates, introductions, and ride and housing choices.
     Then publish `PRIVACY_POLICY_DRAFT.md` in Coach tools, Setup, Agreements.
   - **Liability waiver:** legal review of `docs/waiver-draft.md`.
   - **Access:** who holds coach and admin access, and so sees member data.
   - **Schedule:** pools, dates, permit end dates, signup opening times, capacities and cancellation terms, including the
     Olympic Club.
   - **Feature switches:** which ones to turn on for launch.
   - **Setup text:** the incident report form's link and who reads the reports, the financial aid contact (the
     club secretary until then), and the culture pledge. All go in Coach tools, Setup.
   - **Coach reading:** a coach or goalkeeper reads the three newest goalie sets and the five newest skills.
8. **Private records:** James keeps the DNS backup privately (never commit it). Do one Google Workspace send and receive
   check.
9. **Switch-over day** (James runs it): pilot with the beta testers, set the freeze and decision times, then follow
   [docs/cutover-run-sheet-template.md](docs/cutover-run-sheet-template.md), copied to private storage: pause bookings,
   the final TeamUp upload, reconcile, open Tsunami, announce
   ([docs/member-announcement-draft.md](docs/member-announcement-draft.md)), and the WordPress menu link. Cancel any
   events that were only for testing.
10. **Stripe live mode**, only when James says so: run `select public.clear_test_mode_data();` (preview) and then with
    `'CLEAR TEST-MODE DATA'`, then set the live keys, a live webhook endpoint with the 13 events in step 1,
    `STRIPE_ALLOW_LIVE=true` and `stripeMode: "live"` ([docs/deployment.md](docs/deployment.md), step 7).

**Stripe API version.** Pinned in `_shared/lib.ts` as `STRIPE_API_VERSION` (2025-02-24.acacia, stripe-node 17.7.0);
a function test checks every request names it. Stripe's 2026-09-30 version removes `payment_method_types` from
Checkout Sessions (used by `create-checkout`, `pack.ts` and `membership_checkout.ts`) and adds
`allowed_payment_method_types`, so the two change together in one upgrade. Webhook events come in the endpoint's own
version (the test endpoint is 2020-08-27); `handler.ts` reads that and the 2025-03-31 shapes.

## Open questions for James

- **Beta testers:** when they move to the test site, and when test data leaves the live app (F14).
- **Tiers**: Drop In, Member, Competitive and Blocked exist. Add others (for example Student or Coach) once you decide.
- **Going live with Stripe**: when, and who sets the live keys. Test mode is connected and tested.
- **Google sign-in**: keep it off or add it (needs a Google OAuth client).
- **Saturdays at CCSF** are intermittent, so none are seeded; coaches add them in Coach tools (CCSF is in the pool list).

Answered, kept for the record: the privacy policy waits for a lawyer's review and accepting it stays optional;
attendance, inactive members' profiles and the club Gmail's copies are never deleted, and players under 18
can't have accounts (James, Dec 24); payment methods (practices and events take cards and Link; memberships take ACH and
cards; decided Dec 12, Link allowed again Dec 15); the email sender (the club's Gmail account, Dec 21; group messages
still use Google Groups); the TeamUp migration (imported Dec 16 from James's exports, kept out of this repo; players
connect their history by email, and duplicates were reviewed with James); staying on the Supabase Free plan (Dec 22);
no captcha for launch (Dec 22).
