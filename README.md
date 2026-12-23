# SF Tsunami practice signup

Replaces TeamUp for SF Tsunami Water Polo. Players tap Field or Goalies on a practice, pay with Stripe Checkout, and the
spot confirms automatically. Members (monthly, quarterly, annual; 8 practices a month) are confirmed without paying.
Coaches run practices, events and tournaments, member tiers, payments and refunds from Coach tools.

Stack: **Supabase** (Postgres, Auth, Edge Functions) + **Stripe Checkout** + a static site in `site/` using supabase-js.
Supabase project: `vpmfdpfyziyjyicebbcc`.

## Install on a phone

Open [SF Tsunami Practice Signup](https://signup.tsunamipolo.org/) and tap **Install Tsunami** on the sign-in or Practices screen.

- **iPhone or iPad** — In Safari, tap **Share**, then **Add to Home Screen**. If **Open as Web App** appears, turn it on, then tap **Add**. [Apple’s instructions](https://support.apple.com/guide/iphone/iphea86e5236/ios)
- **Android** — Follow Chrome’s install prompt. You can also open Chrome’s **More** menu and choose **Install and create shortcut**. [Chrome’s instructions](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid)

Open **Tsunami** from your Home Screen and sign in. Practice signup and payment require an internet connection.

## How it fits together

| Piece | What it does |
|---|---|
| `supabase/migrations/001_schema.sql` | Tables, row-level security, and every signup rule: capacity, holds, waitlist, memberships, refunds. |
| `supabase/migrations/002_payment_fixes.sql` | Payment fixes (late or duplicate payments are refused and refunded, retried webhooks change nothing), practice cancellation, memberships from Stripe, pools list, 8 practices a month. |
| `supabase/migrations/003_admin.sql` | Coach admin: tiers, refund windows (full, then a percentage, then none), price lock, events and tournaments, invites, versioned agreements, receipt numbers, the payments view, coach refunds and member stats. |
| `supabase/migrations/004_refund_left.sql` … `022_owed_block.sql` | 004: refunds never exceed what is left of a payment. 005: TeamUp's rules (Dec 12), Complimentary, Olympic Club, bootcamp credits, required profile, USA Water Polo agreement, email outbox. 006: TeamUp import, connected automatically by email. 007: ACH memberships, annual plan as one payment. 008: failed renewals. 009: discount codes. 010: a coach adds or charges someone after a session. 011: many players at once (found by the rush test). 012: tidy-ups from Supabase's security and performance checks. 013: coach activity log. 014: nightly money check against Stripe, and the problems list. 015: download my data, close my account. 016: treasurer's report and attendance trends. 017: new database functions start closed to players and visitors; coach powers need two-step sign-in; a coach can only promote a confirmed email and the last coach cannot be removed; payment and agreement records survive account deletion; practices with signups (or TeamUp registrations) cannot be deleted or cancelled around the refunds; agreement links must be `https://`. 018: players can only record agreement consent through the versioned acceptance flow. 019: the Dec 13 capacity fixes applied to the functions that actually run (they had been made in `001`, which later migrations replace): a member's practices in one month are counted one signup at a time, switching lists on the waitlist keeps your place, and a coach marking someone paid cannot overfill a practice. 020: a person's whole history in one place, like TeamUp's customer page: every session booked here and in TeamUp (a carried-over registration shows once), every payment in both, and their TeamUp memberships; players see their own, coaches anyone's. 021: the TeamUp tab shows a TeamUp person's whole history (no limit per person) in the same shape, with the TeamUp status rules in one place. 022: a tab must be paid before the next signup: someone who owes for a session a coach added them to cannot sign up, join a waitlist or claim a spot, and waitlist promotions pass over them (they keep their place) until it is paid or waived. |
| `023_admin_role.sql` through `026_checkin_teams.sql` | Staff levels (admin and coach) and check-in. Applied Dec 15 with the matching Edge Functions and site. Staff can sort field players into teams by pool, balance practice cohorts, and check players in. Players see their own team. |
| `027_owed_held_spot.sql` | A spot held for someone (a waitlist offer, or their own unpaid hold) can't be claimed or paid for while they owe for a session (`claim_held_spot`, and `pay_problem`, which `create-checkout` asks). Paying what they owe stays allowed. Applied Dec 15. |
| `028_member_lock.sql` | One membership change per member at a time: Stripe sometimes sends "subscription created" and "updated" together for a new member, and two copies of a one-time annual payment could arrive at once. `apply_subscription` and `record_membership_once` now take a per-member lock first, so the second waits instead of failing (it had failed 3 times on Dec 15, and Stripe retried) or adding a second year. Applied Dec 15. |
| `029_public_schedule.sql` | The schedule for signed-out visitors: `public_schedule(p_days)` returns the next 28 days (at most 90) of practices and events that everyone can join, with the pool, price and how many field, goalie and waitlist spots are taken. It returns counts only: no names, notes or user ids, and invite-only or tier-only sessions are left out. The only database function a signed-out visitor can run. Applied Dec 16. |
| `030_teamup_merge.sql` | Combining two TeamUp records for the same person, only when an admin confirms. `coach_teamup_duplicates()` suggests pairs (same name, phone or birthday, or the emails file giving one person another's email) with what matches and what differs; `coach_teamup_merge(a, b)` moves the second record's sessions, payments, memberships and credit onto the first and remembers its email and details as aliases, so later uploads and sign-ups with either email land on the merged record; `coach_teamup_not_same(a, b)` stops a pair being suggested again. Connecting an account that already has a TeamUp record merges the two after a confirm. The emails file no longer merges records by itself: a clash goes to the suggestions. Closing an account also blocks its aliases from coming back. |
| `031_teamup_new_exports.sql` | TeamUp's December 2026 report layouts ("Customer Name", "Customer Email", "Membership Name", "Offering Type Name", "Venue Name", "Event Starts At") are accepted alongside the older ones (`teamup.normalize_row`). TeamUp's times without a zone (payment and refund times) are read as Pacific, not UTC. The Customer List's first Gender column counts; TeamUp's binary "Male"/"Female" field does not. A session row with no email goes to the one no-email TeamUp person with that name, under the email they were given; otherwise it is left out and counted (`no_email_left_out`), so the coach can upload All Attendances again after giving them an email. The site applies the emails file straight after the Customer List. |
| `032_teamup_bad_emails.sql` | An email column holding something that isn't an email address (TeamUp's Invoices had "none" in 3 rows) counts as no email, so it no longer creates a fake TeamUp person who gathers several people's names. `teamup.drop_bad_emails()` removed the one such record and its 3 invoice rows when 032 was applied. |
| `033_teamup_counts.sql` | The Members list's practices, cancels, late cancels, no-shows and last practice, and the check-in roster's "no-shows in all", add the sessions of the TeamUp records connected to the account (`teamup.session_counts`), read the way the practice history reads them. Upcoming TeamUp bookings are not counted, and a booking that came over as this app's signup counts once. |
| `034_attendance_sessions.sql` | Attendance goes by session, goalies counted with the field players. `public.attendance_sessions()` lists each practice on the app's schedule that has signups or TeamUp bookings (matched by the import, or starting within 45 minutes of it that day), and each other TeamUp session (one day, pool and class, with "Goalie - " taken off the class name). TeamUp bookings matched to an app practice count there until the player connects. An app practice nobody signed up for is not a session. `coach_attendance_weeks` returns one row per week (source app, teamup or both) with `attended_of_spots` for the fill rate; `coach_attendance_slots` covers TeamUp's history too; `coach_attendance_sessions` lists every session for the new "Session by session" table. |
| `035_no_marketing_question.sql` | The profile no longer asks about marketing (team news by email): `profile_missing` stops requiring it, and the form and Coach tools no longer show it. The column stays for TeamUp's exports, and `confirm_my_profile` still accepts the key from an old tab. The one player-facing database message that said "came" (why an account can't be closed yet) now says "attended". |
| `036_teamup_names.sql` | TeamUp's names as people read them, in every history screen: "Class Registration: Water Polo Practice at ..." reads "Practice at ...", Olympic Club reads "Olympic Club tournament", and "Course Registration:", "Membership Purchase:" and "(SF Tsunami Water Polo)" are dropped (`teamup.nice_item`, `teamup.session_name`). What was imported is unchanged. The app's own Olympic Club sessions read "Olympic Club tournament" too. |
| `037_olympic_club_name.sql` | Olympic Club reads just "Olympic Club" in history (TeamUp's and the app's own), not "Olympic Club tournament" as 036 had it. In sentences the app says "Olympic Club session". |
| `038_teamup_people_speed.sql` | The TeamUp tab loads in about 0.15 s instead of 3.5 s with the real import: the "same name as someone else" flag works out the shared names once instead of comparing every person with every other. Same columns and flags as 030. |
| `20261218022106_practice_scheduling.sql` | Admins preview bulk edits and recurring or selected practice dates. Rescheduling keeps existing bookings and payments attached. |
| `20261218022245_reconcile_teamup_scheduling_payments.sql` | TeamUp feature updates. Staff roster notes and allergies, late booking, account credit, membership pauses, pro-rata bootcamp pack refunds, member reports, and optional Web Push. |
| `20261218022434_staff_invites.sql` | Staff added by email before they have an account (Coach tools → Setup → Coaches → Add staff by email). The admin or coach level is applied when someone signs up with that email and confirms it, never before; an existing confirmed account gets it at once. It never lowers anyone, and the activity log names the admin who added the email. |
| `20261218023554_pack_needs_bootcamp.sql` | The bootcamp pack is only offered while a bootcamp is on the schedule (not cancelled, not started yet), as well as being on sale in Setup. Without one, the Account page hides it and Checkout refuses to start a purchase. |
| `20261219011511_practice_limits.sql` | Two rules on the practice table itself, so every screen and script follows them: a spot limit can't go below the spots booked or held, and a pool has one practice per start time (events, bootcamps, Olympic Club and cancelled practices don't count). |
| `20261219011538_refunds_owed.sql` | A cancellation saves what it owes (`signups.refund_owed_cents`) as it cancels, so a refund interrupted before or after Stripe is finished by an hourly job (`refund-retry`, which calls `send-refunds`) and never sent twice. `coach_refunds_due()` lists what has not gone through, however old. |
| `20261219021304_recurring_checkout_and_pack_refunds.sql` | A player has one membership Checkout open at a time (`recurring_checkouts`), so two tabs or a double tap can't start two subscriptions, and a second subscription never replaces the one in use. Choosing another plan, or the same one at a new price, closes the open Checkout first. A pack refund reserves its sessions and amounts when it starts, so bookings and cancellations can't change it, and a failed or refused refund puts them back. |
| `20261219024344_late_refund_failures.sql` | Stripe can accept a refund and take it back days later. `record_refund_failed` undoes that refund once, with its own line in the payment history, and Reports lists it until the money is refunded again or the entry is marked as looked at. A cancelled signup's failed refund is not sent again by itself. |
| `supabase/seed.sql` | Launch prices, pools, membership plans, and Tue/Thu practices at MLK Jr. Pool for the next 12 weeks. |
| `supabase/functions/` | `create-checkout`, `stripe-webhook`, `cancel-signup`, `cancel-practice`, `billing-portal`, `refund-payment`, `discount-sync`, `charge-saved-card`, `close-account`, `money-check`, `pause-membership`, `send-push`, `send-email` and `send-refunds`. They move facts between Stripe and the database functions; they decide nothing themselves. |
| `site/` | The app shell and views in `app.js`, client setup and requests in `supabase-client.js`, staff scheduling in `practice-scheduling.js`, the player account in `account.js`, and the Coach tools Members, Payments, Reports, Setup, TeamUp and USA Water Polo workflows in `coach-members.js`, `coach-payments.js`, `coach-reports.js`, `coach-setup.js`, `coach-teamup.js` and `coach-usawp.js` (the last loads only when its tab opens), with the CSV reader they share in `csv.js`. The pinned Supabase SDK is in `vendor/`. |
| `PRIVACY_POLICY_DRAFT.md` | Review-only draft matching the current data and account-closure behavior. It is not published in the app; confirm the listed open items before publishing through Coach tools, Setup. |
| `tests/` | Database tests, function tests, browser checks, a rush test, and live checks against the real project (see Testing). |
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
- A refund that doesn't go through is tried again every hour, without refunding twice. Until then it is listed under
  Coach tools, Practices, Needs attention.
- Stripe can also take back a refund it accepted, up to 30 days later (a closed card, for example). The app then stops
  showing it as refunded and lists it under Reports, Problems. It isn't sent to the same card again by itself: an admin
  refunds it from Payments, as account credit or to the card.

## Coach tools

- **Practices**: add practices and events or tournaments, edit them, see what needs attention (refunds that
  have not gone through, with **Send refunds now**, and open holds). On each card: the roster with phone, emergency contact and USAWP number, Mark paid, No-show (after it ends),
  Remove, Invite, Copy emails (for a Google Group or Bcc), and Cancel. Once a session has started, **Add player** adds
  someone who came without signing up: their membership, Complimentary plan or a credit covers it as usual; otherwise
  they owe it (a Pay button in their app and a Pay link to send), paid another way, no charge, or **Charge card** if
  they turned on Coach charges on their Account page.
- **Bulk edit practices**: admins pick a start date and can narrow by end date, weekday, pool, or current start time.
  Preview the dates before changing pools, hours, or field and goalie limits. Existing bookings stay attached, and
  saving is blocked if a lower limit would displace a booked or held spot.
- **Add multiple practices**: repeat on selected weekdays through the pool permit end date, or pick any dates on
  the calendar for one-off sessions. Both options preview the dates and skip practices already on the calendar
  at the same pool and start time. All dates and times are Pacific.
- **Events and tournaments**: a name, an optional end day for multi-day events, their own price, who can sign up
  (everyone, certain tiers, or invite only), signups open right away or by tier, and the usual refund rules or none.
  Memberships and Comp do not cover events; everyone pays the event price.
- **Members**: search, filters (Pending agreements, USAWP needs action, USAWP: player to choose, Coaches, Paying members, each tier), practices,
  cancels, late cancels and no-shows over 90 days or all time, and a detail view with contact, USAWP, birthday with age
  on Dec 31, emergency contact and sign-in method. Set a tier (optionally until a date) and make or remove coaches here.

  When USA Water Polo keeps two memberships for one person, the import combines them into one card and the player picks
  theirs on their Account page.
- **Tiers**: Drop In and Member are automatic (by membership). Comp (free practices) and Blocked (cannot sign up) are
  set by a coach. Add your own: a practice price, practices included each month, and early access in hours for
  practices and for events.
- **Payments**: every payment with a receipt number, filters by status (Paid, Partly refunded, Refunded) and practice
  date, totals, and a Refund button for any amount up to what is left. Refunds made in Stripe show up here too.
  Above it: **Still owed** (players a coach added who have not paid: Charge card, Copy Pay link, Mark paid, Waive) and
  **Failed membership payments** (Stripe's retries, and when coverage stops).
- **Setup**: a **pause switch** for bookings and payments (admins; for the switch from TeamUp or a problem after
  opening: players cannot book, claim, switch role, pay or buy, while Stripe events, refunds, emails, cancelling and
  coach actions carry on; held spots get back the time lost on resume), prices and refund rules (with who changed them last), tiers, agreements (code of conduct, privacy
  policy and the USA Water Polo agreement, versioned; a new version keeps the statements players tick, one per line,
  unless the coach edits them, and asks everyone to agree again unless the coach unticks that; the USA Water Polo
  agreement has statements for members and for players on a trial, and players say which applies; "Fix text" never
  changes the statements), memberships, **discount codes** (% off,
  dates, usage limit, drop-ins and/or memberships, never Olympic Club; players type a code, there is no list), pools and
  coaches.

**Two-step sign-in.** Coaches see players' contact, emergency and medical details and can refund payments, so Coach
tools need a 6-digit code from an authenticator app (1Password, Google Authenticator, Authy, Microsoft Authenticator)
in every session. The first time a coach opens Coach tools they scan a QR code to set it up; after that they type the
code each time they sign in, within 15 minutes or Supabase signs them out ("Limit duration of AAL1 sessions").
The database enforces it (`is_coach()` requires it), not only the page. Players are never
asked. Supabase refuses a code if the two steps of checking it arrive from different internet addresses (a VPN or iCloud
Private Relay can do this); the app quietly tries again up to three times, then tells the coach to turn the VPN off or
change network. A coach who loses their phone: in the Supabase dashboard, Authentication, Users, open their account and delete
the authenticator factor; they set it up again on their next visit.

**Deleting accounts.** An account with payments or agreement acceptances cannot be deleted (the club keeps those
records). Set the player's tier to Blocked instead.

Email to players is not built in: Copy emails gives a list to paste into a Google Group post or Bcc.

## Testing

The local suites use Postgres 16, Deno 2 and Node with Playwright.
[GitHub Actions](.github/workflows/tests.yml) runs them with disposable Postgres and fake Stripe.
Automatic Pages publishes start when site files change. Both automatic and manual deploys wait for the same test workflow.
Both also stop unless production already has every migration and Edge Function in the commit (`scripts/check_live_backend.py`, read-only, using the backup's `SUPABASE_DB_URL` secret, which must reach the same project the site calls in `site/config.js`, or nothing is checked). The function check sends a GET with the site's public anon JWT; a 401 stops the publish because it may come from the gateway rather than the function. It cannot tell whether a
deployed function has the latest code, so redeploying changed functions stays a rollout step. After the rollout, rerun the
publish from Actions.

After adding a migration, run `python3 tests/check_migrations.py` to verify that the SQL test includes it in order,
then `scripts/schema_snapshot.sh` to regenerate `supabase/schema.sql` (the whole database as it stands after every
migration: one current definition of each table, function, policy and grant) and `docs/data-model.md` (a diagram of the
tables and their foreign keys). Commit both; CI fails if they are out of date. The migrations stay the source of truth;
read the snapshot, or its diff in a pull request, to see what actually runs.
Follow the [maintenance and CI checklist](docs/maintenance-and-ci-checklist.md) for the frontend rollout.

`tests/callable_functions.txt` lists every database function that players or signed-out visitors can call, and the check
each one makes (`admin`, `coach`, `own`, `public` with a reason, or `delegates:` to the function that checks). After
`tests/db_test.sql`, `tests/callable_functions_test.sql` compares it with the database: a new callable function without a
line, or a function whose check no longer appears in its body, fails CI and prints the line it expects.

Every GitHub Action in `.github/workflows` is pinned to a full commit SHA with its version in a comment
(`actions/checkout@<sha> # v5`), so a moved tag can't change what CI runs; `python3 tests/check_actions_pinned.py`
checks this in CI. Dependabot (`.github/dependabot.yml`) opens a weekly pull request for action and Playwright updates.

```bash
createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql
psql -v ON_ERROR_STOP=1 -q t1 -f tests/callable_functions_test.sql
```

Ends with `ALL DB TESTS PASSED` (run it with `-v ON_ERROR_STOP=1`). Uses `tests/auth_stub.sql` in place of Supabase's auth schema.

```bash
deno task check
```

Type-checks the Edge Functions and their tests.

```bash
deno task lint
```

Lints the site, the Edge Functions and the tests (CI runs it too). Settings are in `deno.json`: the bundled Supabase SDK
is skipped, and three rules are off because they do not fit this code: `no-window` and `no-window-prefix` (the site runs
in browsers, where `window` is normal) and `no-import-prefix` (each Edge Function imports its packages by `npm:` or
`jsr:` URL, as Supabase deploys them one at a time).

```bash
deno task test:functions
```

Tests against a real local Postgres with all migrations cover the webhook, refunds, coach charges to a saved card, the
money check, closing an account, and where Stripe sends payers back and how the functions read a coach's two-step sign-in
from the token. Only Stripe's API is faked, and
webhook signatures are made and verified with Stripe's own library. Connects to
`postgres://postgres:postgres@127.0.0.1:5432` unless `TEST_DATABASE_URL` is set, and creates scratch databases
`tsunami_fn_test` and `tsunami_fn_refunds`.

The [practice checkout and refund transitions](docs/payment-state-transitions.md) document the lifecycle invariants and
the generated event-ordering and credit-conservation cases covered by the refund tests.
The [practice booking transitions](docs/booking-state-transitions.md) list the booking states, the rules that hold
after every step, and the generated booking sequences that check them (`SEQUENCE_SEED=n` replays one run).

```bash
npm ci --prefix tests/site
(cd tests/site && npx playwright install chromium)
node tests/site/smoke.cjs
```

Drives the site in Chromium with a recording fake of supabase-js, then checks every table, column, filter, database
function and argument the site uses against the real schema. Uses `PGHOST`/`PGUSER`/`PGPASSWORD` (defaults
127.0.0.1 / postgres / postgres). Every screen is checked for sideways scrolling. Options:
`DEVICE="iPhone 13"` (or any Playwright device, such as `"Pixel 7"` or `"iPhone SE"`) runs it as that phone; `DARK=1`
in dark mode; `AXE=tests/site/node_modules/axe-core/axe.min.js` (installed by the browser test setup) also runs axe-core's WCAG 2.1 A and AA
checks on every screen; `SITE_TEST_DB=name` picks the scratch database, for runs side by side; `SHOTS=/some/dir`
saves screenshots. GitHub Actions runs the phone and axe-core checks together in the Browser on phone workflow.

```bash
node tests/site/header_fit.cjs
```

Checks the header at nine widths from 320px phones to desktop, in light and dark mode: the team name is never cut off
(on a phone it wraps to "Tsunami / Water Polo") and the page never scrolls sideways.

```bash
python3 -m pip install -r tests/rush/requirements.txt
python3 tests/rush/rush_test.py
```

Rush test: dozens of players tap at the same instant against a local database. It checks a practice never holds more
people than it has spots, the waitlist keeps the order people tapped, and nobody gets a deadlock. Never point it at
the real project. Set Postgres `max_connections` above 100 to cover the largest scenario and its coordinator.

**Times of day.** The database runs in UTC, so from 4 or 5 PM Pacific its date is already tomorrow, and on a month's
last evening its month is already the next one. Two kinds of check cover this:

- `tests/db_test.sql` checks the rules that take a date (a member's monthly count, pauses, discount codes, credit and
  USA Water Polo expiry, session labels) at 8 PM on January 31 and the evening before, where the UTC date is already
  the next day. They pass or fail the same at any hour.
- The [Clock workflow](.github/workflows/clock.yml) runs the database, Edge Function and concurrency suites, plus
  `tests/clock/now_checks.sql` for rules that read the current time, with the clock moved to seven moments: a
  month's last and first minutes, 4:30 PM (UTC already tomorrow), the start and end of overnight quiet hours, and
  both daylight saving changes. `tests/clock/run_at.sh` needs Linux and libfaketime, so it runs in CI: on pull
  requests that touch `supabase/` or `tests/`, weekly, and on demand.

**Post-deploy check against the real project** (needs a Supabase personal access token; creates four throwaway
`tsunami-e2e-*@example.com` accounts, a player, an admin ("coach" in the file), a coach at the attendance-only level
("staff") and a "leaver" who closes their account (the payment check uses
the leaver as a second player who pays), plus a
`tsunami-e2e-event`; reserves and gives up real spots, then deletes them). Run cleanup and setup again before each
live check: each leaves memberships and signups behind, and the payment check refuses to start on a used player.

Setup gives the test admin and coach an authenticator and writes their secrets to the JSON file (mode 600), so the tests can type
the coach's code (`tests/live/totp.cjs`).

Setup also picks the two practices the checks sign up for: the next two open ones starting more than 26 hours from now,
because the payment check expects a full refund when it cancels. If there aren't two (the evening before a practice,
or a holiday week), it copies the next real practice's pool, price, caps, refund rules and time of day onto later days
when that pool is free at that time, named `tsunami-e2e-copy-*`, which cleanup removes.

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

**Staff levels, check-in and teams on the real project** (024–027). `roles_live.py` signs in as each level through
Supabase's own API and checks what it can read and call: visitors nothing; a player only their own rows; a coach
(attendance level) rosters with medical notes and emergency contacts, check-in and teams, but no payments, refunds,
settings or other people's rows; an admin also sees payments, but only after the authenticator code. `staff_live.cjs` drives
the hosted site in Chromium: the coach opens check-in, the player checks in with the pool code, the coach moves them
to a team, adds a walk-in who then owes $15, and ends a practice marking a no-show. The walk-in can't sign up, and
`create-checkout` refuses a held spot while they owe (027), then opens Stripe Checkout once it's paid. Both make their
own `tsunami-e2e-*` practices and probe rows; cleanup removes what's left.

```bash
python3 tests/live/accounts.py setup vpmfdpfyziyjyicebbcc /tmp/live.json
python3 tests/live/roles_live.py /tmp/live.json vpmfdpfyziyjyicebbcc
SITE=https://signup.tsunamipolo.org node tests/live/staff_live.cjs /tmp/live.json vpmfdpfyziyjyicebbcc
python3 tests/live/accounts.py cleanup vpmfdpfyziyjyicebbcc
```

During rollout of the staged TeamUp importer, pause coach imports from the database migration until the new site
is published. The database revokes the legacy import function when the staged publisher takes over.

**TeamUp import at real volumes** (made-up people at TeamUp's real row counts, all `@example.invalid`): times each
500-row upload and the scheduled atomic publication. Use a disposable staging project with empty TeamUp tables and a coach fixture created there. The script checks, imports, and cleans up against that same project.

```bash
python3 tests/live/accounts.py setup-teamup <staging-ref> /tmp/staging-live.json
python3 tests/live/teamup_volume.py /tmp/staging-live.json <staging-ref> \
  --confirm-disposable-project <staging-ref>
```

`scripts/supabase_sql.py <ref> file.sql` (or `-c "sql"`) runs SQL on the project through the Management API.
`scripts/backup.sh` makes an encrypted backup (see Backups); it was tested by restoring a backup of the local test
database into an empty one: every table's row count, every function, policy and trigger matched.

**A problem only someone else can see:** ask them to open the site with `?debug=1` (for example
`https://signup.tsunamipolo.org/?debug=1`), do what goes wrong, press **Copy log** in the yellow panel and paste it.
`site/debug.js` records their browser and window size, each tap, each scroll or focus change the app's code asks for
(with where in the code), and any jump in the scroll position they didn't make themselves, with its likely cause.
It records no names or contact details, and keeps the log in the tab until it is closed.

## What is deployed (project `vpmfdpfyziyjyicebbcc`, Dec 18 2026)

| Piece | State |
|---|---|
| Database | Supabase has applied the scheduling and TeamUp payment updates listed above, staff added by email (20261218022434, applied Dec 18), and the pack only while a bootcamp is scheduled (20261218023554, applied Dec 18). Practice limits (20261219011511), refunds owed (20261219011538), one membership Checkout with reserved pack refunds (20261219021304) and late refund failures (20261219024344) were applied on Dec 18, Pacific. The prior migration ledger covers 001–038 (038, faster TeamUp tab, applied Dec 16; 037, Olympic Club name, applied Dec 16; 036, TeamUp names, applied Dec 16; 035, no marketing question, applied Dec 16; 034, attendance by session, applied Dec 16; 033, TeamUp sessions in the Members counts, applied Dec 16; 032, TeamUp emails that aren't addresses, applied Dec 16; 031, TeamUp's new report layouts, applied Dec 16; 030, merging TeamUp records, applied Dec 16; 029, the public schedule, applied Dec 16; 028, the per-member lock, applied Dec 15 after the bug audit; PR #6's 023–026 and the held-spot fix 027 applied Dec 15 2026, with all ten Edge Functions redeployed and the site published from the same commit; every function and access rule on the project matches the tested build). The supported CLI repair recorded `005`–`016` and the previously applied `018` after their schema effects were checked; a dry run identified only `017_security.sql`, which was then applied to production using `db push --include-all`. Live checks confirm `is_coach()` requires JWT `aal2`; coach promotion requires confirmed email and preserves the last coach; payment and agreement records are protected from account deletion; practice/TeamUp deletion and cancellation guards are installed; and agreement URLs require HTTPS. Authenticated users still cannot update `profiles.code_of_conduct_at` (`has_column_privilege` is false). 24 practices, Tue Dec 15 2026 to Thu Mar 4 2027; Dec 24 and Dec 31 are cancelled for the holidays. |
| Settings | Drop-in $15, Olympic Club $20. Signups open 7 days ahead. Full refund until 2 hours before, none after. Unpaid holds last 35 minutes, waitlist claims 30. A member is promoted automatically more than 3 hours before. Quiet hours 8 PM to 9 AM. 28 field and 4 goalie spots. Plans: Monthly $60, Quarterly $165 and Annual $600 (one payment), each 8 practices a month, practices only; Complimentary, which only coaches assign (unlimited practices, Olympic Club and bootcamps). Agreements: code of conduct and USA Water Polo, version 1 each. |
| Cron | `expire-holds` every 5 minutes; `push-alerts` and `email-send` every minute; `refund-retry` hourly at :41; `membership-reminders` daily at 17:17 UTC; `money-check` daily at 11:23 UTC (3:23 AM PST), through `pg_net`, with the project address and token in Vault (`project_url`, `money_check_token`). |
| Edge Functions | All fifteen are deployed (two-step sign-in is checked in `_shared/claims.ts`). `stripe-webhook` (Stripe signs it) and `money-check`, `send-push`, `send-email` and `send-refunds` (the cron token or an admin) have Supabase's JWT check off; the other ten require a signed-in user. |
| Secrets | `SITE_URL=https://signup.tsunamipolo.org`, `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` (test mode), `MONEY_CHECK_TOKEN` (the same value as Vault's `money_check_token`). Stripe sends payers back to the page they started from when that is the live site or a local copy (`http://localhost` or `http://127.0.0.1`, any port), and to `SITE_URL` otherwise (`_shared/return_url.ts`). |
| Auth | Email and password on, Google off. Confirm email on, minimum password length 10, secure password change on (Dec 13). Authenticator-app two-step (TOTP) on, and a user with one is signed out if they do not enter the code within 15 minutes. Site URL is `https://signup.tsunamipolo.org`; redirect URLs allow it and `http://localhost:8080` (plus `127.0.0.1:8080`) for local testing. Sign-up and password emails go through custom SMTP: the club's Gmail account (`smtp.gmail.com`, a Google app password), set Dec 2026; see step 4. |
| Site | `site/config.js` has the project's public anon key, and `siteUrl` is `https://signup.tsunamipolo.org` (the local address when run on localhost). `.github/workflows/pages.yml` targets Cloudflare Pages and `site/_headers` sets browser security headers. GitHub Actions secrets are configured; workflow run 16 succeeded at commit `58bb277` after the GitHub Actions secret was updated. The `pages.dev` signup page loads with HTTP 200 and expected security headers. On Dec 14, both Google and Cloudflare DNS returned `sf-tsunami-signup.pages.dev` for the `signup` CNAME. The live signup URL returned HTTP 200 through Cloudflare with the expected headers. The WordPress root returned HTTP 200; Google Workspace MX still points to `smtp.google.com`, though mail delivery was not tested. See step 3. |
| Plan | Free. James does not plan to upgrade. Free-plan pause and backup limits are documented in step 4b. |

To try it now: open https://signup.tsunamipolo.org, or run it locally with `cd site && python3 -m http.server 8080`
and open http://localhost:8080. Paying needs the Stripe
steps below.

## Remaining setup

Do all of this in **Stripe test mode** first. Never commit a Stripe key or the Supabase service-role key, and never
paste one into a chat: secrets go only in the Supabase dashboard.

1. **Stripe (test mode).** In the Stripe dashboard with Test mode on:
   - Developers, API keys: copy the secret key (`sk_test_...`).
   - Developers, Webhooks: add an endpoint `https://vpmfdpfyziyjyicebbcc.supabase.co/functions/v1/stripe-webhook` for
     `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `customer.subscription.created`,
     `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`,
     `charge.refunded`, `refund.failed`, `refund.updated` (11 events). On an existing endpoint, add `checkout.session.async_payment_failed`
     and verify that all 11 events are selected. Leave its API version as Stripe sets it: the handler reads both the
     older and the 2025-03-31 event shapes, and the functions call Stripe at the version pinned in `_shared/lib.ts`.
     Copy its signing secret (`whsec_...`).
   - Settings, Billing, Customer portal: turn it on and allow cancelling subscriptions.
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
   - A complete local DNS backup is at `/Users/jamesmeiners/Documents/Codex/2026-12-13/i-x20/work/tsunamipolo-dns-backup-2026-12-13.txt` (mode 600; do not commit;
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
     secret must continue to point at `https://signup.tsunamipolo.org`.
   - Review `PRIVACY_POLICY_DRAFT.md`, confirm the club's legal name, under-18 process, hosting and service providers,
     and approve the wording. Then publish it as an optional privacy policy in Coach tools, Setup, Agreements.
   - **Left, at launch:** the menu link. Appearance, Editor, Navigation, menu "Navigation" (the header). On the New
     Players dropdown, ⋮, Add submenu link: "Practice signup", `https://signup.tsunamipolo.org`; then ⋮, Move up once so
     it follows Join Tsunami; Save.
4. **Email.** Sign-up confirmation and password emails use custom SMTP (Authentication, Emails, SMTP settings):
   host `smtp.gmail.com`, sent from the club's Gmail account with a Google app password. A Gmail account sends about
   500 emails a day, and if its password changes or 2-Step Verification is turned off the app password stops working
   and these emails stop. The password-reset email template is `supabase/templates/password-recovery.html` (a code,
   not a one-time link, so mail scanners cannot use it up).
   Emails to players (waitlist spots, Pay links, membership reminders, failed payments, codes ending) are queued in
   `email_outbox`; the `email-send` cron job wakes `send-email` once a minute when some are waiting, using the Vault
   entries `project_url` and `money_check_token`. It sends through the same Gmail account: set the Edge Function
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
   - Multi-Factor: TOTP (App Authenticator) enroll and verify **on**. Coach tools depend on it. "Limit duration of
     AAL1 sessions" **on**: someone with an authenticator app who does not enter the code within 15 minutes of
     signing in is signed out. SMS codes need the Pro plan and an SMS provider.
   - URL Configuration: Site URL `https://signup.tsunamipolo.org`; redirect URLs only that and the localhost testing
     addresses above (with `/**` for paths on those hosts), no other hosts.
4b. **Nightly backup (needed on the Free plan).** Add the two GitHub secrets in "Backups" below, then run the
   workflow once by hand. James decided Dec 15 to stay on the Free plan: it keeps no backups, pauses a project after a
   quiet week, and has no leaked-password check. So `site/password.js` refuses leaked passwords itself, on sign-up,
   password change and reset: it sends HaveIBeenPwned's range API the first 5 characters of the password's SHA-1 and
   nothing else, and allows the password if the list can't be reached. A request made straight to Supabase skips that
   check; the minimum length and the lowercase, uppercase and digit rule are still enforced by Supabase.
4c. **Phone alerts.** Web Push is enabled on the signup site. Players opt in under **Account and receipts → Phone alerts**.
   On iPhone or iPad, open the app from the Home Screen before turning on alerts (iOS or iPadOS 16.4 or later).
   The public VAPID key is in `site/config.js`. The private key, public key and subject are in Supabase Edge Function
   secrets as `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, and `VAPID_SUBJECT`. Keep the current pair for existing subscriptions.
   The `push-alerts` cron job calls `send-push` once a minute when alerts are waiting, using the existing Vault entries
   `project_url` and `money_check_token`.
5. **First coach. Done Dec 12: James.** For a fresh project: create your account on the site, then in the SQL editor:
   `update public.profiles set role = 'coach' where email = 'you@example.com';`
   Sign out and in again, open Coach tools and set up two-step sign-in. After that, coaches promote others from Coach
   tools, Members (only accounts whose email is confirmed). The code of conduct links to the team's Google Doc:
   make sure that doc is shared as "Anyone with the link can view", or players cannot open it.
6. **Test in test mode before any live key.** Card `4242 4242 4242 4242`, any future date, any CVC. Everything in this
   list was run with real Stripe test payments on Dec 13 2026 (`tests/live/stripe_live.cjs`, all passed); repeat it
   by hand on the hosted site before going live.
   - Pay for a drop-in; check the spot confirms and the receipt shows under Account.
   - Cancel 2 hours or more before; check the full refund appears in Stripe and in payment history. Cancel another
     within 2 hours; check it is a late cancel with no refund (for a member, it counts against their 8 that month).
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

Setting up a fresh Supabase project instead: enable `pg_cron` and `pg_net`, run every file in `supabase/migrations/`
in order (001 through 033) and then `seed.sql` in the SQL editor (or `supabase link` then `supabase db push`), and run
`select cron.schedule('expire-holds','*/5 * * * *','select public.expire_holds()');` (the migrations
schedule every other job themselves). Make a long random token and store it twice: as the `MONEY_CHECK_TOKEN` function secret,
and in Vault with `select vault.create_secret('<token>', 'money_check_token');` and
`select vault.create_secret('https://<ref>.supabase.co', 'project_url');`. Then `supabase functions deploy`
(`supabase/config.toml` turns off the JWT check for `stripe-webhook`, `money-check`, `send-push`, `send-email`
and `send-refunds` only), and set the
public anon key in `site/config.js`. For phone alerts, see the Web Push configuration above.

## Backups

The Free plan keeps no backups, so `.github/workflows/backup.yml` makes one every night at about 3 AM Pacific. It runs
`scripts/backup.sh`: Supabase's own `supabase db dump` (roles, schema, and all data including accounts), packed into
one file and encrypted with a passphrase (AES-256), then kept for 90 days under the workflow run's **Artifacts**. The
repo is public, so the file is never stored unencrypted; without the passphrase it cannot be opened. The same run
touches the project, which keeps Supabase from pausing it in quiet weeks.

**One-time setup (James).** In GitHub, the repo's Settings, Secrets and variables, Actions, add two repository secrets:

1. `SUPABASE_DB_URL`: in Supabase, press **Connect**, choose **Session pooler**, and copy the URI. It looks like
   `postgresql://postgres.vpmfdpfyziyjyicebbcc:[YOUR-PASSWORD]@aws-0-us-west-2.pooler.supabase.com:5432/postgres`.
   Put the database password in place of `[YOUR-PASSWORD]`. If you don't know it, reset it in Database, Settings
   (nothing else in this app uses it) and use letters and numbers only, so it works in the URI.
2. `BACKUP_PASSPHRASE`: a long random passphrase (16 characters or more) from your password manager. **Keep it
   there**: a backup cannot be opened without it.

Then open Actions, **Nightly database backup**, **Run workflow**. It should finish green in a few minutes, with the
row counts of the main tables in its summary (counts only, no names).

**If a run fails,** GitHub emails you. The usual causes: the project is paused (resume it in the Supabase dashboard),
or the database password changed (update `SUPABASE_DB_URL`). GitHub also stops scheduled runs in a public repo after
60 days without commits; turn the workflow back on under Actions if it says so.

**To rehearse a restore** open Actions, **Backup restore rehearsal**, and run it on `main`. It takes the latest successful
nightly backup from `main`, decrypts it with the existing Actions secret, restores it into an isolated Postgres 17
container, and checks that the core and TeamUp row counts match and the Auth triggers and applicable Cron jobs can be
recreated. The workflow reports elapsed time and counts. The database and decrypted files are temporary. This rehearses
database recovery. A release still needs separate checks for Auth sign-in, external integrations, and Stripe reconciliation.
The [hosted staging recovery runbook](docs/hosted-recovery-rehearsal.md) covers those checks with synthetic data,
including the guarded API smoke, cleanup, and a redacted report; it does not authorize production recovery.

**To restore** (into a new Supabase project, or this one after a disaster):

1. On a Mac, install the two tools once: `brew install gnupg libpq` (then `brew link --force libpq` for `psql`).
   Download the newest `tsunami-db-YYYY-MM-DD` artifact from a green run, unzip it, then decrypt and unpack it
   (it asks for the passphrase):
   ```bash
   gpg --decrypt tsunami-db-YYYY-MM-DD.tar.gz.gpg | tar -xz
   ```
2. Create the new project (Postgres 17), turn on the `pg_cron` and `pg_net` extensions, and copy its Session pooler
   URI as above. Load the three files, as Supabase's restore guide does:
   ```bash
   psql --single-transaction --variable ON_ERROR_STOP=1 --file roles.sql --file schema.sql --command 'SET session_replication_role = replica' --file data.sql --dbname "NEW_SESSION_POOLER_URI"
   ```
3. Run `scripts/restore_extras.sql` on it (SQL editor, or `psql --file`). A dump leaves out Supabase's own schemas, so
   this puts back the two triggers on `auth.users` (a profile for each new account, and linking TeamUp history) and
   the scheduled jobs that exist in the restored schema. Verify `cron.job` includes the refund retry, push dispatcher,
   and TeamUp jobs when those features are present.
4. Add the Vault secrets `project_url` and `money_check_token`, redeploy the Edge Functions and set their secrets, and
   point `site/config.js`, Stripe's webhook and Supabase's Authentication settings at the new project (see "Remaining
   setup"). Payments are also kept by Stripe, so its dashboard can confirm anything recent.

## What has been verified, and what has not

Verified locally (Postgres 16, Deno 2.9, Chromium):
- All database rules: checks in `tests/db_test.sql` (Dec 15), including TeamUp's rules, the TeamUp import, the
  combined practice and payment history (here and in TeamUp; players see only their own), failed
  renewals, discount codes, coach add and charge after a session, the activity log, the money check, downloading and
  closing an account, the treasurer's report and attendance trends, security (two-step coaches, kept records, and
  consent recorded only through the versioned acceptance flow), tiers,
  comp and blocked players, early access,
  invites, events, the three refund windows, price lock, agreements and versions, receipts and payment statuses,
  coach refunds and member stats. Four rules were broken on purpose and the tests caught each one.
- Players acting at the same moment (`tests/rush/rush_test.py`, 63 checks): includes one player opening several
  membership Checkouts at once, a pack refund racing bookings with the same credits, a refund failing while it is still
  being recorded or while its pack is refunded again, and Stripe's "subscription created" and "updated" arriving
  together for a new member, and the same annual payment delivered twice at once (028; both failed before it).
- The site with a fake database (`tests/site/smoke.cjs`, 520 checks, also as an iPhone and in dark mode; an axe-core
  finding now fails the run instead of only being printed),
  including slow page reloads (as on a phone) for the bugs found in the Dec 15 audit: a Confirm or I agree button that
  stayed greyed out after a failed save, "This site is not set up yet" flashing on every page load, and a new player's
  card naming only the code of conduct. Each of these checks fails on the code before the fix. Also the Dec 16 changes:
  the public schedule for signed-out visitors (counts, no names), one-line rows for practices that haven't opened,
  the details summary on the Account page, "paying" and "waiting" counts in the coaches' list, and the waitlist wording.
- The webhook logic against the real database (Stripe faked): payment confirms a spot; a retried webhook changes nothing;
  a late payment on a full practice is refunded automatically (with and without the cron having run); a second
  payment for one spot is refunded; a failed refund returns 500 so Stripe retries; forged signatures are rejected;
  memberships, membership invoices and dashboard refunds are recorded; a cancel in the late window refunds 50%; a
  coach's partial refund can be retried without refunding twice and cannot refund more than was paid; a refund
  interrupted before Stripe, after Stripe or partway through a cancelled practice is finished once by the retry; a refund
  that fails after Stripe accepted it is undone once, however often Stripe says so, and is not sent again by itself. Not
  seen with Stripe itself yet: the rollout steps in HANDOFF.md end with a test card that does this.
- All functions type-check; 130 function tests pass (Dec 18), including one membership Checkout per player (double taps,
  switching plans, a changed price, no bank debit, a refused request, a second subscription), a pack refund that is pending, failed (at once or days later), refused or unanswered, a coach charging a saved card (declined, needs the
  player's bank, already charged before a timeout, settled meanwhile and refunded), the money check and closing an
  account, pausing a membership, buying the bootcamp pack and sending phone alerts. The site's flows in a browser (520 checks), and that every call it makes matches the schema and is allowed
  for signed-in users. Also run as an iPhone 13, a Pixel 7 and an iPhone SE, and in dark mode, with axe-core's WCAG 2.1
  A and AA checks on every screen (no problems) and no screen wider than the phone. Opening a roster or Coach tools
  keeps the page where it was, and the 15-second refresh keeps open sections, table scrolling and focus.
- Speed and size budgets (`tests/site/smoke.cjs`, scenario 39), on a mid-range phone on slow 4G: the booking screen
  shows within 2.4 s and loads at most 10 of the site's files and 130 KB gzipped, none of them coach tools' code;
  coach tools show within 3.5 s, with at most 18 files and 185 KB. Measured Dec 21: 1.9 s, 10 files and 113 KB for
  booking; 3.0 s, 18 files and 164 KB for coach tools. Sizes include supabase-js (48 KB); times use the test's
  stand-in for it.
- Rush test (`tests/rush/rush_test.py`): dozens of players tapping at the same instant never overbook a practice, the
  waitlist keeps tap order, and nobody gets a deadlock.

Verified on the real project (`tests/live/site_live.cjs`, 44 checks, passed on the hosted site Dec 14; test accounts
and event deleted afterwards). Since Dec 13 it also covers: Download my data (the file holds the player's own profile,
signups and TeamUp history, and no Stripe IDs), Coach tools Reports (the nightly money check's history, "Run the check
now", the money report and CSV, 26 weeks of attendance, the activity log), and a player closing their account (the
profile is blanked, the sign-in is removed and can't be used again). Also:
- Email sign-in; the live schedule, $15 price and MLK address; tapping Field holds the spot in the database and reaches
  the payment step; giving up a hold through `cancel-signup`; a membership confirms a goalie spot with no payment and
  shows "1 of 8 practices used"; cancelling it; row-level security (a player sees only their own signups and profile);
  agreements recorded with their version; the coach's Practices, Members (with live counts), Payments and Setup tabs;
  a coach sets a player to Comp and that player is then confirmed for free; a coach adds an invite-only $85 event and
  a player is told it is invite only. Signed-in users can call only the player and coach database functions (each
  coach function checks the caller is a coach); visitors who are not signed in can call none. Also: every function answers CORS preflight, rejects calls without a signed-in user, and the
  webhook refuses unsigned requests. The `expire-holds` cron job runs every 5 minutes and succeeds.
- The TeamUp import at TeamUp's real volumes (`tests/live/teamup_volume.py`, Dec 14, made-up people): 479 customers,
  261 memberships, 11,980 attendances, 5,136 invoices, 61 credits and 40 emails in 39 requests. The slowest took 3.2
  seconds against Supabase's 8-second limit; Finish import took 1.4 seconds.

Verified with real Stripe test-mode payments on the real project (`tests/live/stripe_live.cjs`, Dec 14 2026, 63 checks
in one run, all passed, with the site served locally so Stripe sends payers back to it; test accounts and practices
deleted afterwards, then the nightly money check, run by hand, found the 79 test charges of the last 3 days all
matched). Rerun Dec 15 against https://signup.tsunamipolo.org after PR #6 (023–026) was deployed: 57 checks passed in
the full run; steps I and L failed only because Stripe's test bank debit took 68 seconds to clear against a 60-second
wait (the app recorded it 2 seconds after Stripe), and both passed (10 checks) once the wait was 3 minutes. The live
site check (`tests/live/site_live.cjs`) passed 44 of 44 the same day. The test admin is now `admin` (024). After 027
(Dec 15, on the hosted site): the full payment run passed 65 of 65 in one run, the site check 44 of 44, the permission
check (`tests/live/roles_live.py`) passed, and the check-in check (`tests/live/staff_live.cjs`) passed 29 of 29 with
axe-core finding no WCAG 2.1 A or AA problems on its 7 screens (after fixing the four it found: team and check-in button
names, the owed Pay button's contrast, and one initials colour). Stripe's hosted Checkout, Stripe's own webhook delivery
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
- A coach makes a discount code, a second player adds it, a drop-in and a Monthly membership are half price in Stripe,
  and turning the code off sets the subscription to end. That player turns on Coach charges and pays once (Checkout
  saves the card for off-session use); a coach adds them to a session that already started and charges the saved card
  off-session; a second added session is paid from the Pay link after it ended.
- Practice and event Checkout offers cards (Apple Pay and Google Pay ride on cards) and Link, and no ACH bank debit,
  Cash App Pay, Klarna or Amazon Pay. Link was hidden from Dec 13 to Dec 15; Stripe confirmed that Link's bank option
  (Instant Bank Payments) confirms at once and settles like a card, so it cannot outlast a held spot, and James turned
  Link back on (Dec 15). Membership Checkout offers ACH bank debit and cards; if a Stripe
  account has no ACH, it falls back to cards instead of failing.

Not run yet:
- Real ACH timing: Stripe's test bank settles at once, but a live ACH payment takes about 4 business days and can fail
  later (a failed ACH payment costs $4). Failed ACH and card renewals are not tested yet (see the failed-renewals plan).
- Apple Pay and Google Pay, receipt emails (Stripe does not email receipts in test mode), and membership renewals.
- Failed renewals and a declined or bank-confirmed coach charge with real Stripe: tested with Stripe faked only.
- Emails to players: `send-email` sends the outbox (promotions, owed payments, membership reminders, failed payments,
  codes ending) once its SMTP secrets are set; tested with the mail server faked. Confirm one real email after the
  secrets are set.
- Google sign-in, and confirmation and password-reset emails.

## Open questions for James

- **Privacy policy**: `PRIVACY_POLICY_DRAFT.md` reflects the current retention behavior and lists the remaining items
  for club review. It is not published; privacy acceptance remains optional. Secretary contact: `secretary@tsunamipolo.org`.
- **Tiers**: Drop In, Member, Comp and Blocked exist. Add others (for example Student or Coach) once you decide.
- **Going live with Stripe**: when, and who sets the live keys (step 7). Test mode is connected and tested.
- **Payment methods**: practices and events take cards and Link (no slow bank debits); memberships take ACH and cards
  (decided Dec 12; Link allowed again Dec 15).
- **Google sign-in**: keep it or not (needs a Google OAuth client).
- **Email sender**: the club's Gmail account sends sign-up and password emails and the player emails in the outbox
  (step 4). Messages to the whole group still use Google Groups.
- **Saturdays at CCSF** are intermittent, so none are seeded; coaches add them in Coach tools (CCSF is in the pool list).
- **TeamUp migration**: James will export TeamUp data at switch-over. Plan: import it privately (never into this public
  repo), let each player connect their new account to their TeamUp history, and carry over remaining memberships and
  session credits (a coach-set tier with an end date can carry a membership over without charging again). The import
  needs the export's column headers and the kinds of passes TeamUp sold, to map them.
