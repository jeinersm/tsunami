# SF Tsunami practice signup: handoff

Goal: replace TeamUp for SF Tsunami Water Polo with a Fog-style app (https://fogwaterpolo.com/app): players click a practice, pay through Stripe, and it confirms automatically. Owner: James (a player, not a TeamUp admin).

Stack decision: **Supabase** (Postgres, Auth, Edge Functions) + **Stripe Checkout** + a **static site** (plain HTML/JS with supabase-js). Fog uses Supabase too, so this mirrors it.

## Status (updated Dec 21, 2026)

Pending deployment: `20261219185000_coach_charge_attempts.sql` persists each saved-card charge's Stripe parameters,
idempotency key and initiating admin. A retry checks consent and the debt immediately before replaying the exact request.
When eligibility has changed, it instead looks up the attempt in Stripe without creating a charge. Stripe Search can lag,
so an absent or inconclusive result needs manual reconciliation and never releases the attempt. A definitive decline or
cancellation allows a new attempt. The payment and original admin's activity entry are recorded together. An unresolved
attempt also blocks closing the player's account; after resolution, account closure removes its saved receipt email.

Live: `20261221120000_usawp_import.sql`, the USA Water Polo import, and `20261222050000_usawp_two_memberships.sql` (two
memberships for one person, below) are applied in production, and the 2026-12-21 export is staged there. The coach
uploads the export again (the staged run was worked out before two memberships fold) and then presses Apply.
Pending deployment: only `20261222080000_usawp_agreement_trial_choice.sql` (membership or trial, below). Applying it to
production and recording its version in `supabase_migrations.schema_migrations` wait for James's OK.
- Membership or trial (`20261222080000_usawp_agreement_trial_choice.sql`, James, Dec 22 2026): most players are not on a
  USA Water Polo trial, so the agreement asks "Which describes you?" ("I have a USA Water Polo membership" or "I'm using a
  USA Water Polo trial") and the player ticks only that choice's statements (`agreements.statements` for members,
  `agreements.trial_statements` for a trial; only the USA Water Polo agreement may have trial statements). The choice is
  saved as `agreement_acceptances.on_trial`, shown in a member's details in Coach tools and in the data download
  (`usa_water_polo.agreed_as`). The migration publishes version 2 with James's wording and keeps version 1 agreements
  counting: `agreements.counts_from` is the earliest version whose acceptance still counts, a new version asks everyone
  again unless the coach unticks "Ask everyone who agreed to an earlier version to agree again", and `missing_agreement`
  and the `agreement_status` view (players read their own rows, coaches everyone's) apply it. Tests: the `usawtrial:`
  checks in `tests/db_test.sql` and the "trial choice" and "agreements:" checks in `tests/site/smoke.cjs`.
The import fills the member number, expiry, birthday, pronouns and membership status that players left blank from USA Water Polo's
membership-status export. It never reads or stores gender, and it never overwrites something a player confirmed. Sure
matches are filled; uncertain matches become cards a coach answers by hand ("same person" or "not the same"), and the
answers are remembered, so the same pair is not asked about again next month. Players with a TeamUp record but no account
yet keep what was matched, and it carries over when they sign up.
- Monthly routine: download the membership-status export from USA Water Polo, then Coach tools, USA Water Polo, choose
  the file, check the cards, and press Apply. A staged upload expires after a day, or as soon as someone uploads a newer
  one, and can be applied once. Uploading the same export twice changes nothing.
- Where the rules live: `supabase/migrations/20261221120000_usawp_import.sql` (the `usawp` schema and the
  `coach_usawp_*` functions: stage, preview, answer, undo, apply). The browser only parses the CSV and shows what the
  database returns. Tests are the `usawp:` checks in `tests/db_test.sql` and the USA Water Polo checks in
  `tests/site/smoke.cjs`.
- Two memberships for one person (`20261222050000_usawp_two_memberships.sql`): USA Water Polo sometimes keeps two
  memberships for one person. Two export people fold into one card when each has exactly one candidate, the same record,
  and both birthdays are present, and either the full names match and the birthdays are within 7 days, or the last names
  match and the birthdays are equal (Katie and Kaitlyn), or the last names and first letters match and the birthdays are
  within 7 days. The kept membership has the latest expiry among the people who fold together (nulls last), then the
  lower person number. The kept one and the people that pass the rule with it fold when none of them is matched by a
  remembered answer, or all of them are; another person on the same record (say, one matched by a remembered answer,
  or one with a later expiry) stays a card of its own and doesn't stop the fold. The card matches by its best
  membership and lists all of them; a combined card a coach confirmed stays combined next month. A folded person's own
  card can't be answered (`coach_usawp_answer` refuses it). Apply fills the kept (newer) number, expiry and status,
  leaves the birthday alone when the memberships disagree, and saves the memberships as `usaw_choice` on the profile
  (or the TeamUp record).
- The player's question: the Account page card "USA Water Polo has two memberships for you. Which one is yours?" with a
  "This one is mine" button per membership, and a pointer on the booking screen (never blocks booking; not in `setupTodo`).
  With three or more memberships every screen gives the count as a word ("three memberships", a numeral past ten;
  `countWord` in `site/view-helpers.js`): the card, the pointer, the preview's "Three USA Water Polo memberships", its
  counts line ("... with more than one USA Water Polo membership, shown as one.") and the member page, which reads
  `coach_members`' `usaw_choice_count`.
  `choose_usawp_membership(p_number)` sets the number, expiry, status and birthday from the pick (an expiry the record
  already holds for that number that is the same or later stays, with its status), remembers the answers and clears the
  question, with a `usawp_choice` line in the activity log. Typing one of the offered numbers counts as choosing it (the
  same expiry, status, birthday, answers and `usawp_choice` line, through `usawp.pick_membership`), except that an
  expiry or birthday typed in the same save wins (a typed expiry clears the status); typing another number clears the
  question and the status without answers or a log line.
  A change of whitespace or case alone is no change. An import where the person has one membership again (USA Water
  Polo combined them) clears the question once the record holds one of their numbers and none of the question's other
  numbers is anywhere in the file (`cleared` in Apply's result); two rows that merely stopped folding keep it. A linked
  TeamUp record never holds a question (the player only sees the account's). A TeamUp person's question moves to the
  account when they sign up (without resetting "details confirmed"), if the account has no question and its number is
  one of the question's or none; otherwise it is dropped from the record. When TeamUp records merge, the combined record
  keeps its own question, else the other's; if it is linked to an account, the question moves to the account by the
  same rule or is dropped. Apply puts no question on a TeamUp record linked since the upload. A dropped question comes
  back at the next import if the two memberships are still there and Apply reaches the account; an account holding a
  different valid number is only reached after a coach confirms its card. It goes when the account closes.
  Coaches see "USAWP: player to choose" in Members and a line on the member page ("USA Water Polo: two memberships,
  waiting for the player to choose"). Rules and functions are in the migration; tests are the `usawp2:` checks in
  `tests/db_test.sql` and the two-memberships checks in `tests/site/smoke.cjs` (the card, the pointer, the error toasts,
  three memberships on each screen, a 320-pixel phone, and scenario 39's budgets).
- Prompts: a player whose USA Water Polo status is Action Required, Unpaid or Invalid sees "USA Water Polo shows your
  membership as <Status> (as of <date>). Sign in at USA Water Polo to finish it so you're covered at practice." Coaches
  see the status on the roster and at check-in. Editing the member number clears the status until the next import
  (unless it is one of the numbers the two-memberships question offered: that is a choice).
- Privacy: a staged upload keeps its people (and the names, birthdays and numbers of their possible matches) only while
  it can still be applied; Apply and the next upload delete them, and the run keeps a summary line. Answers and undos are
  in Activity (`usawp_answer`, `usawp_undo`, names only). Closing an account drops it from any staged upload and scrubs
  the import's log lines about it, including ones written while it was a TeamUp record under another name.
- Scale (local Postgres, made-up data, 470 TeamUp customers and a 550-row export, run as an admin; `tests/scale/usawp_scale.sql`,
  not run in CI): stage 0.21 s, preview 0.01 s, one answer 0.01 s, apply 0.03 s, far inside Supabase's 8 s limit.

Steps 1 to 4 of the original list below are built **and deployed** to Supabase project `vpmfdpfyziyjyicebbcc`
(database, seed, cron, all ten Edge Functions), and so is the coach admin side from James's review of Fog's admin
(`003_admin.sql`). **James's Dec 12 decisions (below) are built and deployed too** (migrations `004` to `010`), in
Stripe test mode:
- `005_teamup_rules.sql`: TeamUp's rules (2-hour cancel, 7-day signups, 30-minute claims, 8 PM to 9 AM quiet hours,
  automatic promotion of covered members), Complimentary, Olympic Club, bootcamp credits, required profile fields,
  the USA Water Polo agreement and expiry warnings, an email outbox (nothing is sent yet).
- `006_teamup_import.sql`: the TeamUp import in Coach tools; history connects automatically by email.
- `007_memberships.sql`: ACH for memberships, the annual plan as one payment, early renewal.
- `008_failed_renewals.sql`: one day of cover after a failed renewal, a coach list, a member email.
- `009_discount_codes.sql`: hidden discount codes for drop-ins and memberships (`discount-sync` function).
- `010_coach_add.sql`: once a session has started, a coach adds someone who came without signing up; they owe it (a Pay
  link), paid another way, no charge, or a coach charges their saved card (`charge-saved-card` function) if the player
  allowed that on their Account page.

The confidence round James asked for (Dec 13 and 14) is built and on the project (migrations `011` to `019`, checked
Dec 14; the Edge Functions were redeployed from `main` the same day):
- `011_concurrency.sql`: fixes from the rush test (`tests/rush/rush_test.py`, dozens of players tapping at once).
- `012_hardening.sql`: tidy-ups from Supabase's security and performance advisors.
- `013_activity_log.sql`: who changed what, in Coach tools.
- `014_money_check.sql`: a nightly check of Stripe against the database (`money-check` function, 3:23 AM Pacific)
  and one Problems list for coaches.
- `015_my_data.sql`: players download everything the app holds about them, or close their account
  (`close-account` function). The club's financial records stay; personal details are blanked.
- `016_reports.sql`: the treasurer's report (by month and by what was paid for, with a CSV of every payment) and
  attendance trends.
- `017_security.sql`: database functions start closed by default, coach powers require two-step sign-in, and protected
  records and practice cancellations are guarded.
- `018_acceptance_security.sql`: players can only record agreement consent through the versioned acceptance flow.
  Applied manually in the Supabase SQL Editor. The missing history for `005`–`016` and `018` was reconciled with the
  supported Supabase CLI repair workflow after checking their effects in the remote schema. The CLI dry run identified
  only `017_security.sql`; it was applied to production with `supabase db push --include-all`. The remote migration
  ledger now contains `001`–`022`. Rechecked through the connected Supabase project: `is_coach()` requires JWT `aal2`,
  coach promotion requires a confirmed email and preserves the last coach, protected account and agreement records
  cannot cascade-delete, practice and TeamUp registration deletion/cancellation guards are installed, agreement URLs
  must be HTTPS, and authenticated users still cannot update `profiles.code_of_conduct_at` (`has_column_privilege`
  is false).
- `019_capacity_fixes.sql`: the Dec 13 "Fix signup capacity and membership allocation" change edited functions in
  `001`, but later migrations replace those functions, so it never took effect (and a missing bracket in its test
  stopped `tests/db_test.sql` early, so the suite had not been passing since). 019 makes the same three fixes in the
  functions that run: one member's monthly practices are counted one signup at a time, switching lists on the
  waitlist keeps the player's place, and a coach marking someone paid cannot overfill a practice.
- `020_history.sql` (James, Dec 14: "show a player's full practice history, including TeamUp, and let admins view a
  player's whole history like TeamUp"): `history_for(user)` builds one list of every session booked here and in
  TeamUp (connected records only; a carried-over registration shows once; an unpaid hold that expired is left out),
  every payment in both, TeamUp memberships, and totals. `my_history()` for players (Account page, Practice history
  and Payment history), `coach_member_history(user)` for coaches (Members, a member's detail, "Practice and payment
  history"; needs two-step sign-in). TeamUp people who are not connected yet are seen in the TeamUp tab.
- `021_teamup_person_history.sql` (James, Dec 15: "remove the limit per person"): the TeamUp tab's person view shows
  all of a TeamUp person's sessions (it showed the first 60), in the same list as a member's history.
  `teamup.history_parts` and `teamup.session_status` hold the TeamUp side once; `history_for` uses them and gives
  the same result as in 020 (compared for every test person).
- `022_owed_block.sql` (James, Dec 15: a "tab"): someone who owes for a session a coach added them to cannot sign
  up, join a waitlist or claim a spot (`join_problem`), even one their membership covers; waitlist promotions pass
  over them, and once nothing is owed a trigger offers them any spot they were passed over for.
- Migrations 023–026 (PR #6, deployed Dec 15 with the Edge Functions and site) add the admin role, staff
  permissions, the membership lock for held spots, and practice check-in with teams. James's account is now admin.
- `027_owed_held_spot.sql` (Dec 15) closes the gap 022 + 025 left: a spot held for someone who owes can't be
  claimed (`claim_held_spot`) or paid for (`pay_problem`, asked by `create-checkout`) until they pay what they owe;
  the site shows "Pay what you owe first" on the held spot. Paying the tab itself stays allowed.
- Live tests for 024–027 (Dec 15): `tests/live/roles_live.py` checks what each level can read and call on the real
  project (visitor, player, coach, admin, with and without the authenticator code); `tests/live/staff_live.cjs` drives
  the hosted site through check-in with the pool code, teams, a walk-in who owes, the 027 refusal in `create-checkout`,
  and the end-of-practice no-show screen. `tests/site/smoke.cjs` does not reach the check-in screens, so phone-width
  and axe-core checks for them live in `staff_live.cjs` (`AXE=/path/to/axe.min.js`).
- Bug and persona audit (Dec 15). `028_member_lock.sql` (applied) stops two membership webhooks for the same new
  member failing on each other (the logs showed 3 such failures, retried by Stripe) and a doubled one-time payment
  adding two years. Site fixes: buttons that stayed greyed out after a failed save while the player was still typing
  (`setBusy` now dims buttons with a class instead of disabling them in a page that isn't redrawn while someone types);
  "Agreed" shows as soon as the code of conduct is accepted; "This site is not set up yet" no longer flashes while the
  page starts; a new player's card points to the Account page's list of steps; a member past their 8 practices is
  told why they pay; Setup lists Complimentary as given by a coach (it showed "null practices a month" and an Edit
  that could not save); the download's file name uses the Pacific date.
- Persona fixes (Dec 16). `029_public_schedule.sql` (applied): signed-out visitors see the next four weeks under the
  sign-in box, with the pool, price and spots taken, but no names or coach notes; invite-only and tier-only sessions are
  hidden. Practices that haven't opened yet are one-line rows ("Opens in 3 days") until they open or the player is on
  them. A player whose details are confirmed sees a short summary with "Edit my details" instead of the whole form. The
  coaches' practice list adds "N paying" (spot held, at Checkout) and "N waiting". The waitlist rules say
  "Complimentary" instead of "plan". `tests/db_test.sql` had an unescaped apostrophe in a 028 check label, so the suite
  stopped before its last two checks without printing `ALL DB TESTS PASSED`; fixed, and 563 checks pass.
- Merging TeamUp records (Dec 16). `030_teamup_merge.sql` (applied): nothing merges without an admin. Coach tools →
  TeamUp lists "Possible duplicates" side by side (sessions, dates, what matches, what differs) with Merge and "Not
  the same person"; a person's page also has "Same person as another TeamUp record?". A merge combines sessions,
  payments, memberships and credit, keeps the connected record (else the one with an email, else more sessions) and
  records the other's email and name/birthday/phone as aliases (`teamup.aliases`), so re-imports and sign-ups with
  either email reach the merged record and nothing is counted twice. Change from 006: the emails file no longer
  merges a no-email row into a record that already has that email; it suggests the pair instead. Connecting an
  account that already has a TeamUp record merges them after a confirm. `close_account` also blocks the aliases.
  The duplicate finder takes about 1 s on 480 people (Supabase's limit is 8 s). 591 database checks pass.
- TeamUp's new report layouts (Dec 16). James's uploads failed: TeamUp renamed columns in Customer Memberships and All
  Attendances, and the site refused both files, so nothing was imported. `031_teamup_new_exports.sql` (applied) reads
  both layouts; the site recognises both and keeps the first of two same-named columns (the Customer List has two
  "Gender" columns: gender, then TeamUp's binary field). Payment and refund times are Pacific (they were read as UTC).
  Sessions of people TeamUp had without an email follow the emails file when exactly one no-email person has the name.
  Dry run with the real files on a local copy: every 500-row batch under 1.5 s; 11,985 of 11,998 sessions kept (13 for
  people still without an email). The December attendance export stops at the last past session, so for the January
  re-import, export All Attendances through a date in the future so upcoming bookings carry over. 604 database checks.
- Real TeamUp import (Dec 16), run through James's admin account: 479 people, 11,985 sessions, 5,146 payments,
  261 memberships, 61 account credits. James's account connected on its own. `032_teamup_bad_emails.sql` (applied):
  TeamUp's Invoices had "none" as the email on 3 rows, which made one fake person holding three people's names; a value
  that isn't an email address now counts as no email, and the fake record and its 3 rows were removed. Nothing is
  merged yet: James confirms each duplicate pair first. 606 database checks.
- Duplicates reviewed with James (Dec 16): 7 merges he confirmed (one person had three records), and two pairs marked
  "not the same person". The team's old super-admin Gmail had its own TeamUp record carrying a coach's name, phone and
  birthday; it was deleted and its email (only, not that coach's name/phone/birthday) added to `teamup.closed_people`,
  so later imports skip it and signing up with it connects to nothing. Then All Attendances was uploaded again so a
  merged no-email person's session came through: 470 people, 11,987 sessions, 11 sessions still left out (people with no
  email). A re-upload clears and reloads sessions batch by batch, so a player's TeamUp history is incomplete for the
  minute or two it runs: do the January upload at a quiet time. A replace batch takes about 1.2 s in the database.
- `033_teamup_counts.sql` (applied Dec 16): the Members list said "0 practices" for a player connected to hundreds of
  TeamUp sessions; its counts, and the check-in roster's no-show count, now include connected TeamUp sessions.
  611 database checks.
- `034_attendance_sessions.sql` (applied Dec 16): James said the weekly attendance numbers looked off and should go by
  session, goalies with field. TeamUp books goalies as their own class 15 minutes after the practice, so each practice
  counted twice (per-session average halved); TeamUp bookings matched to the app's Dec 15 practice were dropped; and
  empty practices on the app's schedule counted. Sessions now come from one list (`public.attendance_sessions`), and the
  Attendance page adds a "Session by session" table. 618 database checks.
- `035_no_marketing_question.sql` (applied Dec 16): James asked to drop the marketing preference question (team news
  goes out through the Google Groups). It is no longer required, asked or shown to coaches; the column stays. He also
  didn't like "came": the app now says "Attended" (TeamUp's word) for counts and statuses, and plain phrases in
  sentences ("showed up without signing up", "was there but didn't check in"). Database status codes are unchanged;
  the site maps them to words (`HLABEL` in `site/app.js`). 620 database checks, 364 site checks.
- `036_teamup_names.sql` (applied Dec 16): James said TeamUp's "Class Registration"/"Course Registration" wording
  isn't useful: those are practices, and Olympic Club is a tournament. History screens now show "Practice at ...",
  "Olympic Club tournament ..." and membership names without "Membership Purchase:" or "(SF Tsunami Water Polo)";
  a payment for two items is cleaned part by part. Stored TeamUp rows are unchanged. On live data no payment
  description keeps that wording. 625 database checks.
- `037_olympic_club_name.sql` (applied Dec 16): James then asked to drop "tournament". History says "Olympic Club";
  sentences in the app say "Olympic Club session" again, as before 036.
- Fixed Dec 16 (site only): a TeamUp booking carried onto a session here has no account yet (`practice_roster.user_id`
  is null). The "who's going" initials took their colour from the account ID and threw, so one leftover TeamUp booking
  on the Dec 15 practice left every signed-in player on "Loading practices…". `hue()` now falls back to the name and
  can't throw; a site check covers TeamUp rows on cards. Found by the live site test before inviting testers.
- `20261218022434_staff_invites.sql` (applied Dec 18): admins add staff by email before they have an account
  (Setup → Coaches → Add staff by email). `zzz_staff_invite` on `auth.users` applies the level once that email is
  confirmed (named to run after the TeamUp connection, so the log shows the name), uses the entry up, never lowers
  anyone, and logs the admin who added it as the actor. Three people James named (two admins, one coach) are waiting
  on the live project; their emails are in `public.staff_invites`, not in the repo. Tested locally (16 checks) and
  through real Supabase Auth sign-ups on the live project (confirmed at sign-up, and confirmed later).
- `20261218023554_pack_needs_bootcamp.sql` (applied Dec 18): James asked that the bootcamp pack only show while a
  bootcamp is scheduled. `bootcamp_scheduled()` (any bootcamp not cancelled and not started) is now part of
  `pack_problem` and of `my_pack().on_sale`, so the Account page hides the pack and `start_pack_purchase` refuses it
  when none is scheduled. Setup says so under "On sale". Live: no bootcamp is scheduled, so the pack is hidden.
- Refunds and practice limits (applied and deployed Dec 18, after a review of the app): `20261219011511_practice_limits.sql` and
  `20261219011538_refunds_owed.sql`.
  - Refunds: cancelling commits in the database, then refunds in Stripe. A crash between the two used to leave the
    player without the spot or the money, with nothing retrying it. `signups.refund_owed_cents` now records what is
    owed in the same transaction, `refunds_due()` is that minus what has been refunded, and `refundSignupWith` records
    anything already in Stripe before it sends the rest. The `refund-retry` cron job calls `send-refunds` hourly.
  - Practices: the limit and one-per-slot rules were only in the bulk editor; the one-practice editor and Reopen
    skipped them. They are now a trigger (`practice_limits`) and a unique index on the table.
  - `send-refunds` is new; `cancel-signup`, `cancel-practice` and `stripe-webhook` were redeployed with it. The unique
    index can't be made while two active practices share a pool and start time.
- One membership Checkout per player, and reserved pack refunds (applied and deployed Dec 18):
  `20261219021304_recurring_checkout_and_pack_refunds.sql`, from James's uncommitted `035_booking_payment_integrity.sql`
  draft. The draft's practice limit trigger is left out: `practice_limits` already does that.
  - Memberships: `create-checkout` reserves one attempt per player in `recurring_checkouts` and reopens the same Checkout on
    the next tap. `stripe-webhook` clears the attempt once the subscription is saved or is over. `apply_subscription`
    still takes `lock_member` first (028), then the new lock, and keeps the subscription already in use.
  - Packs: `pack_refund_plan` saves the sessions, card part and credit part. Until the refund finishes, those sessions
    can't be booked and the rest of the pack can. A retry finds the refund in Stripe by `metadata.pack_refund_key`, because Stripe
    may forget idempotency keys after a day. `release_failed_pack_refund` undoes the plan when Stripe fails, cancels or refuses it.
  - Fixed while bringing the draft over: the card-only retry reused the refused request's idempotency key; a refused
    pack refund kept repeating the refusal; a failed refund stayed in the ledger and lowered the next quote; a refused
    or test-mode membership attempt could block the player.
  - Switching (James, Dec 18): choosing another plan, or the same one after its price, discount or start date changed,
    closes the open Checkout in Stripe and opens a new one. This includes Annual, which is paid once and has no
    reservation: its open Checkouts are found in Stripe by `metadata.plan_id`. One paid a moment earlier can't be closed,
    so the player is told it finished instead of being sold another. The draft refused the switch for up to 2 hours.
  - Rolled out together with the entry below. There were no pack refunds planned under the old rules and no membership
    Checkouts open in Stripe, so nothing had to be settled first.
- Refunds that fail after Stripe accepted them (applied and deployed Dec 18, **not yet tried with Stripe itself**):
  `20261219024344_late_refund_failures.sql`. Stripe can report a refund as sent and take it back up to 30 days later, for
  example when the card is closed. The app used to keep saying the money went back.
  - Events: `refund.failed`, and `refund.updated` for a refund cancelled in the dashboard. Both call
    `record_refund_failed`, only when the refund's status is `failed` or `canceled`. Other updates change nothing.
  - Ledger: the failed refund keeps its line and gets a second one that takes it back (`<refund id>-failed`), dated when
    it failed, so a closed month's totals don't change. `refund_failures` has one row per failed refund, so a repeated
    event changes nothing. A refund of a payment this app didn't take is ignored (TeamUp shares the Stripe account).
  - Signups: a failure after the cancellation is **not** sent again by `refund-retry`, which would repeat to the same dead
    card. `refunds_due()` leaves it out; an admin refunds it from Payments, as credit or to the card. If a partial refund
    failed before the player cancelled, the cancellation's own refund is still sent.
  - Memberships: what came back can be refunded again from Payments.
  - Packs already refunded: the sessions stay off. Payments offers only the amount that came back, as credit or to the card.
  - Packs still being refunded: the refund is called off and the sessions come back. An admin starts it again.
  - Reports, Problems lists each one with the reason until it is refunded again or marked as looked at. If the customer
    has disputed the payment, it says to settle the dispute first, because refunding again could pay them twice.
  - Limits: refunds that failed before this is live are not picked up. If someone refunds again in the Stripe dashboard
    before a late event for the first refund is processed, the entry stays until it is marked as looked at.
  - Rolled out Dec 18: both migrations, then `stripe-webhook`, `refund-payment`, `create-checkout` and `money-check`, then
    `refund.failed` and `refund.updated` on the test webhook endpoint. Other functions import the same shared files, but
    nothing they do changes. For the live endpoint, keep that order: an older `stripe-webhook` accepts and ignores the two
    events, so a failure in between would be lost.
  - Still to do, once the site is published from `main`: check it with Stripe's test card `4000 0000 0000 5126`, whose
    refund succeeds and then fails within minutes. Pay for a practice, cancel it, and wait for the entry under Reports,
    Problems. Then run the money check, which should list nothing for that charge.
  - Money check (deployed Dec 18): Stripe confirmed that its docs don't say whether a
    charge's `amount_refunded` drops when a refund fails later. The check now adds up the charge's refunds, leaving out
    failed and cancelled ones, so it is right either way. Before, it could say the player had money that came back.
    It asks Stripe once more per refunded charge: a run by hand after the deploy took 9 seconds for 87 charges.
- `038_teamup_people_speed.sql` (applied Dec 16): the TeamUp tab took 3.5 s with the real import (470 people), long
  enough for the live test to time out. Nearly all of it was the "same name as someone else" flag: comparing every
  person with every other called `teamup.norm_name` about 220,000 times, and its fixed `search_path` (012) stops Postgres
  inlining it. The shared names are now worked out once per call (0.15 s). A check confirms the flag goes to exactly
  the people the old rule found; on the real data both find nobody since the merges. 627 database checks.
- Live site test: the money-check step now checks in the database that the nightly run happened in the last 26 hours
  (Reports lists only the latest 5 checks, and a day of test runs pushes the nightly one off it). On a failure the
  test prints the page, the first practice card and the last message. One run timed out once at the player's
  "Complimentary · free" step and passed on the rerun; the cause is unknown.
- Hosting hardening: the GitHub Actions deployment now targets Cloudflare Pages; `site/_headers` adds clickjacking and
  other browser security headers. The Pages project `sf-tsunami-signup` exists on production branch `main`. Both
  GitHub Actions secrets are configured. Workflow run 16 succeeded at commit `58bb277` after updating the GitHub Actions secret; the `pages.dev` signup page
  loads with HTTP 200. A live HEAD response confirmed the CSP includes `frame-ancestors 'none'`, plus
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, Referrer-Policy and Permissions-Policy. A complete DNS inventory was captured from WordPress.com (eight visible rows) and public DNS. A private local
  backup is at `/Users/jamesmeiners/Documents/Codex/2026-12-13/i-x20/work/tsunamipolo-dns-backup-2026-12-13.txt` (mode 600; do not commit; contains verification
  TXT values). The WordPress-managed apex resolves to `192.0.78.24` and `192.0.78.25`; nameservers are
  `ns1.wordpress.com`, `ns2.wordpress.com`, and `ns3.wordpress.com`. Associated `signup.tsunamipolo.org` with Pages,
  then changed only its existing CNAME from `jeinersm.github.io` to `sf-tsunami-signup.pages.dev`. WordPress.com
  confirmed the update. Root A/NS, `www`, Google Workspace MX, `_domainconnect`, and both verification TXT rows were
  retained. No nameserver change was made. Cloudflare reports the custom domain, DNS verification and HTTP
  validation as active. On Dec 14, both Cloudflare and Google DNS returned `sf-tsunami-signup.pages.dev` for the
  `signup` CNAME. The WordPress root returned HTTP 200, and the domain's MX record still points to `smtp.google.com`.
  A request to `https://signup.tsunamipolo.org/` returned
  HTTP 200 from Cloudflare; the response has CSP `frame-ancestors 'none'`, `X-Frame-Options: DENY`,
  `X-Content-Type-Options: nosniff`, Referrer-Policy and Permissions-Policy. Custom-host routing and headers are
  verified from this check. Actual Google Workspace mail delivery has not been tested. Cloudflare Pages supports subdomains
  through an external DNS CNAME after the custom domain is associated.
- Also: add to calendar, a home-screen icon, phone and dark-mode layout fixes, and WCAG 2.1 A/AA checks (axe-core) on
  every screen; Escape and Tab work in every dialog.
- Bug scan, Dec 14: the 15-second refresh no longer closes sections, resets table scrolling or drops focus; opening a
  roster or Coach tools on a practice keeps your place (James saw the page jump to the top in Chrome; not reproduced in
  desktop Chromium, but the scroll position is now restored explicitly); lists over 1,000 rows (payments, members,
  the money CSV) are no longer cut off by Supabase's 1,000-row limit; closing an account no longer gets stuck on
  "Your account is closing"; money shows thousands separators.
- The TeamUp import was timed at TeamUp's real volumes on the real project (`tests/live/teamup_volume.py`): slowest
  request 3.2 seconds against Supabase's 8-second limit.

Practice scheduling and TeamUp payment updates (Dec 17, 2026, Pacific): Supabase applied
`20261218022106_practice_scheduling.sql` and `20261218022245_reconcile_teamup_scheduling_payments.sql` after
001–038. The release includes bulk and recurring scheduling, late booking, account credit, membership pauses, and
pro-rata bootcamp pack refunds, plus roster notes and updated member reports. Checkout and the Stripe webhook run
in test mode. Phone alerts are enabled using the club's VAPID keys. The private key is in Supabase secrets and the
public key is in the site's configuration. A disposable player opted in on the live site in Chrome with a phone
viewport. Cancelling a free test practice through the live coach endpoint produced one notification in that browser,
and the scheduled sender recorded it as sent. The test accounts and practice were removed.

Hosted Monthly renewal rehearsal (Dec 21, 2026, Pacific): passed on the live site and production, Stripe in test mode.
It covers a Monthly bought while another membership still covers the player, which Stripe holds as a trial until that
cover ends. A Stripe test clock moved Stripe's time forward; the clock was made through the Stripe connector, which
can't advance one, so James advanced it in the dashboard (Billing, Subscriptions, Simulations). A disposable test
player was linked to a customer on the clock (`profiles.stripe_customer_id`) and given an Annual membership ending Dec 24
by hand, then bought Monthly on the live site with test card 4242.
- Purchase: Stripe trialing until Dec 24, $0 invoice; database Monthly `trialing` to Dec 24, checkout attempt
  `confirmed` and linked to the subscription; no payment row.
- Clock to Dec 25: trial ended, $60 paid; database `active` to Jan 24, one membership payment (receipt 1508).
- Coach refund of 1508 from Coach tools, Payments: one $60 Stripe refund, succeeded; one `-6000` refund row (1509)
  although `refund-payment` and two webhook events all reported it; membership unchanged, as the dialog says.
- Clock to Jan 25: the renewal paid $60; database `active` to Feb 24, a new membership payment (1512). The refund still
  stood, nothing was charged twice, no payment failures, `refunds_due()` empty, and all 9 webhook deliveries returned 200.
- Receipt numbers skipped 1510 and 1511, and no other payment was made in between: the two repeat reports of the
  refund changed nothing (`on conflict (stripe_id)`) but each took an identity value. Receipt numbers can have gaps;
  they never repeat.
- Limit: only Stripe's time moved. The database ran on the real date, so this checks Stripe's events and how they are
  recorded, not the database's own date rules (those have the fixed-date tests from #48).
- The test player keeps a test subscription; `clear_test_mode_data()` removes it with the rest, and Stripe deletes the
  clock around Jan 20.

Hosted Annual bank (ACH) rehearsal (Dec 21, 2026, Pacific): passed. `checkout.session.async_payment_failed` was added to
the test webhook endpoint first. James bought Annual on the live site with Stripe's test bank accounts.
- A failing account (insufficient funds, R01), on two players: Stripe left the payment unpaid, the attempt became
  `failed`, and no payment or membership was recorded. A TeamUp Annual on one of them was unchanged.
- A succeeding account, on the player whose Monthly had been cancelled to end Feb 24 (test clock): $600 collected,
  one membership payment (receipt 1513), and the membership became Annual to Feb 24, 2028, starting when the paid
  Monthly ends. When that subscription ends, `apply_subscription` ignores it (`superseded`): the Annual covers longer.
- All webhook deliveries returned 200.
- It showed a gap: in live mode the bank failure comes up to 4 business days later, and the player was told nothing.
  `20261222030000_annual_bank_failure_notice.sql` now queues an email (kind `payment_failed`; `send-email` sends it) and a phone alert, and
  `my_membership` returns `bank_failed` for two weeks or until they buy again; the site shows it on the booking screen
  and the Account page. Only the SQL changed: the webhook already calls `finish_membership_checkout_attempt`.

Left before launch: preserve the private DNS backup and do an end-to-end Google Workspace send/receive check (DNS MX
is still pointed at Google; the check here did not send email); configure the two secrets for the nightly backup workflow while
staying on Supabase Free (no automatic daily backups; the project can pause after a low-activity week);
review and approve `PRIVACY_POLICY_DRAFT.md` before publishing it in Coach Setup; email: the outbox sender (`send-email`, 20261222040000) needs the
`SMTP_USER` and `SMTP_PASSWORD` secrets, then one real email to confirm it (README, step 4), a legal review of the liability waiver draft
(`docs/waiver-draft.md`), the Olympic Club
schedule, the final TeamUp upload and switch-over (run it from `docs/cutover-run-sheet-template.md`, copied to private
storage; Coach tools, TeamUp, "Download renewal handoff (CSV)" lists each TeamUp member's next charge and billing
owner, from `coach_renewal_handoff()`, 20261222060000; `docs/member-announcement-draft.md` is the announcement; Coach tools, Setup, "Pause bookings and payments" keeps
Tsunami closed to member writes while the import is published, from `coach_set_bookings_paused()`, 20261222070000), and Stripe live mode when
James says so. Testers are invited from Dec 18 and were told test bookings and payments are cleared before launch while
their accounts and details stay: before switching Stripe to live, run `public.clear_test_mode_data()` (preview, then
`'CLEAR TEST-MODE DATA'`; README, Remaining setup, step 7). It removes test-mode signups, payments, held spots,
memberships bought in the app (Complimentary and TeamUp carry-overs stay), owed sessions and money checks, and clears
`recurring_checkouts`, `profiles.stripe_customer_id` and saved-card flags, since test-mode Stripe customers and cards don't exist in live mode.
Stripe API version: pinned in `_shared/lib.ts` as `STRIPE_API_VERSION` (2025-02-24.acacia, stripe-node 17.7.0), and a
function test checks every request names it, so a library upgrade can't change it quietly. Stripe's 2026-09-30 version
(Endive) removes `payment_method_types` from Checkout Sessions, which `create-checkout`, `pack.ts` and
`membership_checkout.ts` use (cards for practices, events and packs; ACH and cards for memberships), and adds
`allowed_payment_method_types`, which older versions don't have: the two change together, in one upgrade. Webhook
events come in the endpoint's own version: the test endpoint was created at 2020-08-27 (checked Dec 21), and
`handler.ts` reads both that and the 2025-03-31 shapes. Link shows on card sessions unless
`wallet_options.link.display` is `never` (Stripe's "Link with Checkout" page); it's on by James's choice, and Link's
bank payments settle on the card timeline, so the 35-minute hold is unaffected. Stripe is connected in test mode. Other DNS caches may still retain the old CNAME briefly. README.md
has what is deployed, the remaining setup, and what has and has not been verified.

| Piece | State |
|---|---|
| `supabase/migrations/003_admin.sql` | Done, tested and applied. Tiers (coach-set on top of Stripe memberships; Comp, Blocked and custom tiers with price, monthly allowance and early access), refund windows (full until 24 h, 50% until 3 h, then none), price lock once anyone signs up, events and tournaments, invites, versioned agreements, receipt numbers, `payment_list`, coach refunds (`refund-payment`), member stats (`coach_members`). |
| `supabase/migrations/001_schema.sql` + `002_payment_fixes.sql` | Done, tested (148 checks in `tests/db_test.sql` with 003) and applied to the project. 002 fixes three payment bugs found in 001 (an expired hold could overbook, a retried webhook could re-book a refunded player, a second payment for one spot was kept) and adds `cancel_practice_db`, memberships from Stripe, pools, and 8 practices a month. |
| `supabase/functions/*` | All six deployed (`refund-payment` is new). Webhook logic tested against real Postgres (`tests/functions/`). Without Stripe secrets they answer "Online payment is not set up yet" (503) and the webhook answers 500 so Stripe retries. A live Stripe key is refused unless `STRIPE_ALLOW_LIVE=true`. |
| `site/` | Built from the prototype. Smoke-tested with a fake supabase-js (`tests/site/smoke.cjs`) and against the real project with throwaway accounts (`tests/live/`, 29 checks). Coach tools have Practices, Members, Payments and Setup tabs. Cloudflare Pages project `sf-tsunami-signup` is deployed by GitHub Actions (run 16 succeeded after the secret update); `pages.dev` and `signup.tsunamipolo.org` returned HTTP 200 with expected security headers. On Dec 14, Google and Cloudflare DNS both returned the Pages CNAME. |
| `supabase/seed.sql` | Applied: $15 drop-in, signups open 14 days ahead, free cancellation until 3 hours before (005 then set TeamUp's rules: 7 days ahead, full refund until 2 hours before), plans, pools, Tue/Thu practices Dec 15 2026 to Mar 4 2027. |
| `README.md` | What is deployed, remaining setup, verification, open questions. |

Answers from James: memberships cover **8** practices a month (not 10); prices drop-in $15, monthly $60, quarterly
$165, annual $600, from launch; signups open 2 weeks ahead; free cancellation until **3 hours** before practice; MLK
Pool is 5701 3rd St, San Francisco, CA 94124; CCSF is 50 Frida Kahlo Way, San Francisco, CA 94112; Saturdays at CCSF
are intermittent; seed 12 weeks; the team has a Stripe account (keys coming); existing site is tsunamipolo.org (host
unknown). TeamUp: export member info and history at switch-over; players are asked whether to connect their new
account to their TeamUp history; remaining entitlements must carry over. Member data must never be committed: this
repo is public.

Later answers: free cancellation means a full refund until **24 hours** before, then **50%** until **3 hours** before,
then nothing; tiers should exist even though the tiers themselves are not decided; events and tournaments from the
start; email to players is not needed at launch (Google Groups are used today); tsunamipolo.org is on
**WordPress.com**, which also registers the domain and runs its DNS;
50% back between 24 and 3 hours is right; Comp does **not** make events free; the code of conduct is the team's Google
Doc (linked from agreement version 1 on the project).

Stripe test mode is connected and the payment flows pass with real test payments (README, "What has been verified").
The site is served by Cloudflare Pages (checked Dec 14). The WordPress menu link waits for launch. Migrations up to 022
and the Edge Functions on the project match `main` (Dec 15).
James is the first coach (Dec 12). Next: custom SMTP for sign-up emails, then the TeamUp import and claim flow.

## James's decisions, Dec 12 2026 (these replace earlier answers where they differ)

Goal: copy TeamUp's behavior, plus better options for coaches to change how practices are set up. **All built and
deployed by Dec 13** except where marked; later answers from James are noted inline.

Pricing and plans
- Pricing as agreed (drop-in $15, Monthly $60, Quarterly $165, Annual $600). **Olympic Club** is not part of any paid
  membership and stays **$20**.
- Paid memberships (monthly, quarterly, annual): 8 practices a month, **practices only**.
- **Complimentary** plan, as in TeamUp, current members kept on it: financial aid on request, $0; only coaches assign it;
  hidden from the plans players can buy; covers unlimited practices, Olympic Club and bootcamps, all free. It is the only
  thing that makes Olympic Club free.
- **Tiers off for now.** When added (including a future Comp tier) they only control who can sign up or get early
  access; they never cover fees. TeamUp's "Tsunami Member" and "Tsunami Waitlist" ($0 tags) are not migrated.

Cancellations and refunds (replaces 24 h full / 50% / 3 h)
- TeamUp rule: cancelling **2 h or more** before start is a full refund; later is a late cancel with no refund.
- A member's late cancel counts against their 8 practices a month.

Waitlist and sign-up timing (TeamUp defaults; coaches can change each in Setup)
- Sign-ups open **7 days** before start, for everyone (replaces 14 days).
- A spot opening **more than 3 h** before start: the next waitlisted member with a valid membership (practices left this
  month, or Complimentary) is signed up automatically.
- Inside 3 h, and for anyone who has to pay: the next person gets **30 minutes** to claim and pay (replaces the 2-hour hold).
- **8 PM to 9 AM**: claim windows and cancel cutoffs stop counting.
- Each promotion sends an email with a link to the practice.

Practices
- Goalies and field players start at the same time (drop the "Goalies start 7:00 PM" note).
- Coaches can add or charge someone after a practice has happened.

Discount codes (replace TeamUp's board and hardship 50% codes)
- Hidden codes; players see only an "add code" box at checkout. Each code: % off, valid dates, usage limit (unlimited
  allowed), and the purchases it applies to. Coaches see how many times each was used.
- Apply to drop-in practice payments and memberships, never Olympic Club.
- Memberships: the discount applies to every renewal while the code is live. When it stops being live: don't renew (the
  membership ends at the close of its paid period); email the member 7 days before and when it ends, telling them to
  renew in the app at full price or with a new code. Annual plan: one payment, discounted once.
- Later answer: the first email goes **14 days** before, not 7; an early renewal starts when the current membership ends.

Agreements and profile
- Required before booking: the code of conduct and a USA Water Polo / liability waiver, both versioned. Privacy policy
  optional. COVID and vaccine waivers retired.
- Collect gender, pronouns, address and medical notes (coaches only). Later answer: **no family accounts**. USA Water
  Polo number and expiry are required; an expiry before a session warns but never blocks. The liability waiver text is
  still open; the USA Water Polo agreement is live (version 2 asks whether the player has a membership or a trial).

Payments
- Encourage the cheapest method. ACH bank debit for memberships, shown first (about 0.8% vs 2.9% + 30 cents; roughly
  $400 a year if all current members switched). Cards for single practices (ACH takes about 4 days; a failed ACH payment
  costs $4). Annual plan as a single payment (avoids Stripe Billing's 0.7%).
- Done Dec 13: practice and event Checkout takes cards and no slow bank debits (Link was hidden Dec 13 and allowed again
  Dec 15, once Stripe confirmed its bank option clears at once); membership Checkout offers ACH and cards; an
  ACH subscription through Checkout was tested in test mode and works (`tests/live/stripe_live.cjs`, step I).

Failed renewals
- Stripe retries a failed renewal for about 1 to 2 weeks, then cancels. Coverage stops at most 1 day after a failure and
  comes back if a retry succeeds. The member gets an email with a link to update their card. Coaches get a
  failed-payments list (member, plan, amount, date failed, retry status).

Migration from TeamUp
- Move Complimentary members over as they are. Don't migrate the 3 memberships that have been failing for years (clean
  them up first) or the "Tsunami Member" / "Tsunami Waitlist" tags.

## Original brief

## What is already done

| Piece | State |
|---|---|
| `supabase/migrations/001_schema.sql` | Done and **tested**. Tables, RLS, signup/waitlist/hold/membership/refund rules. |
| `tests/db_test.sql` | 43 checks, all passing against local Postgres 16 with a stubbed `auth` schema. |
| `supabase/functions/_shared/lib.ts` | Written, untested (no Deno here). Stripe + service-role clients, auth helper, customer creation. |
| `prototype/artifact-index.html` | The working **UI prototype** (single file, claude.ai artifact, uses a different data layer). Reuse its markup, CSS and render code. |

Run the DB tests:

```bash
createdb t1 && psql -v ON_ERROR_STOP=1 -q t1 -f tests/db_test.sql   # ends with ALL DB TESTS PASSED
```

## What is left (in this order)

1. **Edge functions** in `supabase/functions/`, all using `_shared/lib.ts`:
   - `create-checkout`: POST `{signup_id}` or `{plan_id}`, signed-in user. For a signup: it must be `pending`, owned by caller, hold not expired. Stripe Checkout `mode: payment`, `price_data` in USD for `signup.amount_cents`, `client_reference_id`/`metadata.signup_id` + `user_id`, `payment_intent_data.metadata` and `receipt_email`, `expires_at = now + 31 min` (Stripe minimum is 30; `settings.hold_minutes` default is 35 so the hold outlives the session). For a plan: `mode: subscription`, inline recurring `price_data` using `plan.interval` and `plan.interval_count`, `subscription_data.metadata = {user_id, plan_id}`; refuse if they already have an active membership (send them to the billing portal). Return `{url}`. Use `ensureCustomer`.
   - `stripe-webhook` (`verify_jwt = false`, verify signature with `constructEventAsync`):
     - `checkout.session.completed` (payment): fetch the PaymentIntent with `latest_charge` expanded for `receipt_url`, then call RPC `confirm_paid(signup, pi, session, amount, receipt)`. If it returns `ok:false` (hold expired and the practice filled, or practice closed), **refund the payment immediately** and call `record_refund`.
     - `customer.subscription.created|updated|deleted`: upsert `memberships` by `metadata.user_id` (fall back to `profiles.stripe_customer_id`). Period end may be `sub.current_period_end` or `sub.items.data[0].current_period_end` depending on the account's API version, so handle both. After a membership becomes active, call `promote_waitlist` for upcoming practices.
     - `invoice.paid`: insert a `payments` row (`kind = 'membership'`, `stripe_id = invoice.id`, `receipt_url = hosted_invoice_url`) when `amount_paid > 0`.
     - `charge.refunded`: if a signup has that `stripe_payment_intent` and no `refunded_at`, call `record_refund` (covers refunds a coach issues in the Stripe dashboard).
     - Ignore `checkout.session.expired`: holds expire in the database, and the cron releases them.
   - `cancel-signup`: POST `{signup_id, force_refund?}`. Calls RPC `cancel_signup_db(signup, caller, force)`. If it returns `refund: true`, create the Stripe refund with idempotency key `refund-<signup_id>`, then `record_refund(..., true)`; on Stripe failure `record_refund(..., false)` and tell the caller a coach must refund by hand.
   - `cancel-practice` (coach only): set `practices.cancelled = true`, refund every confirmed Stripe-paid signup, cancel all active signups.
   - `billing-portal`: POST, returns a Stripe Billing Portal URL for the caller's customer (needs `stripe_customer_id`).
   - `supabase/config.toml` with `[functions.stripe-webhook] verify_jwt = false`.
2. **Site** in `site/` (static): `config.js` (Supabase URL, anon key, site URL), `index.html`. Port `prototype/artifact-index.html`: replace its db layer with supabase-js. Screens: sign in (Google + email/password + create account), Practices (All / My practices), Account (profile, club details, membership panel, payment history), Coach tools. Poll or refetch about every 15 s and after actions; no realtime needed.
3. **`supabase/seed.sql`**: schedule from TeamUp (below), generated with `generate_series` in `America/Los_Angeles`. Set `opens_at` and `cancel_by` from `settings`.
4. **README** with deploy steps (below) and a **cron** line: `select cron.schedule('expire-holds','*/5 * * * *','select public.expire_holds()');`
5. Test the Stripe flow in **test mode** end to end before any live key. Nothing in `functions/` has been run yet.

## Signup flow to implement in the UI

Click Field or Goalies on a practice, then call RPC `claim_spot(practice, role)`:
- `confirmed` (membership or free): done.
- `pending`: spot is held; **immediately call `create-checkout` and redirect to Stripe** (this is what TeamUp does: payment happens when you click a practice).
- `waitlist`: show "#n on the waitlist". When someone cancels or a hold expires, the database promotes the next person (to `pending` with a 2-hour hold, or `confirmed` for members). The app must show a banner "A spot opened, pay to claim it" with a Pay button, because there is no email or text yet.
- On return from Stripe (`?paid=1`) refetch; the webhook may take a few seconds, so show "Confirming payment…" and poll.
- Cancel: call `cancel-signup`. Free cancellation until `practices.cancel_by`; after it, no refund.

## Rules already encoded in the database (do not re-implement in the client)

- Each practice has a Field list (default 28) and a Goalie list (default 4) with separate caps.
- Memberships: **annual, quarterly and monthly** plans (`plans`: `interval` month/year + `interval_count`, so quarterly is 1 x 3 months). Each covers **8 practices per calendar month (Pacific)** (was 10 in the first brief; corrected by James) while active (`plans.practices_per_month`). Past the allowance, drop-in price applies. Cancelling in time gives the credit back; a late cancel still uses it. A membership set to end before the practice does not cover it.
- Tiers (`tiers`, `profiles.tier_id`): a coach-set tier wins until `tier_until`; otherwise Member with an active
  membership, else Drop In. `pricing_for` decides blocked, free, event price, comp, membership allowance, then the tier
  or practice price. Events are never covered by memberships or Comp.
- Refunds (`cancel_signup_db`): full until `full_refund_by`, `late_refund_pct` until `cancel_by`, then none; a coach
  removal or practice cancellation refunds in full; `refund_policy = 'none'` events refund nothing. What is owed is saved
  with the cancellation and sent from `refunds_due()`, so every caller can be repeated safely.
- Drop-in price is `practices.fee_cents`, else `settings.drop_in_cents`. **It is 0 (free) until a coach sets it**, so nothing charges by accident.
- Roster view exposes only first name + last initial. Phone, emergency contact and USAW details are visible to coaches only.
- Staff levels (James, Dec 14; migrations 023/024, deployed Dec 15): `profiles.role` is `player`, `coach` or
  `admin`. **Admin** = everything (what "coach" meant before 024; 024 turns every existing coach into an admin).
  **Coach** = practice attendance only: `staff_roster(practice ids)` (names, phone, emergency contact, medical notes,
  USA Water Polo warning, what's owed), `coach_set_no_show`, `coach_attendance_weeks/slots`; no payments, prices,
  settings, members list or practice changes. Checks: `is_admin()`, `is_staff()` (admin or coach); `is_coach()` is kept
  for the ~150 older checks and now means admin. Bootstrap the first admin in SQL: `update profiles set role='admin'
  where email='james@...';` then use `coach_set_role(email, role)` (admins only; the last admin can't be demoted).
  Both levels need two-step sign-in in the session (JWT `aal` = `aal2`); the Edge Functions treat every power as an
  admin power (`staffStatus` in `_shared/claims.ts`). Ship 023–026, the Edge Functions and the site together: an admin
  is refused by Edge Functions still checking for `coach`.
- Check-in (026, James Dec 14): the Check-in screen (`#checkin/<practice id>`, a button on each card for staff from a
  day before until a day after) opens for check-in 30 minutes before the start; staff can fix it until a day after the
  end. Self check-in uses a 4-digit pool code shown on the coach's screen, from 30 minutes before
  until the end. End practice ticks everyone who didn't check in as a no-show (untick anyone who came). Coaches can add
  walk-ins from when check-in opens, as owing only; admins can also mark them paid or free. Birthdays show on the
  roster within 7 days, without the year.
- Teams (026) use the venue name saved in the practice title. CCSF has black, white, blue and green. MLK has
  blue, white, orange and brown. Jean E. Brink Pool in Pacifica has green, white and orange. Olympic Club and
  unrecognized pools have no team board. Changing the available colors clears previous assignments.
  Confirmed field players start in Unassigned. Staff can drag or tap to move them and undo the last change.
  Goalies stay separate. Players see only their own assignment.
- Admins set practice cohorts in the expanded check-in row. A is Nauti Nymphs, B is Merthems and C is Otters.
  Auto-balance mixes cohorts across two to four teams. With four teams, staff can instead keep A on the first
  pair and C on the second, with B filling gaps. Players without a cohort fill the smallest teams last.
  Practice cohorts are independent of billing and signup eligibility.
- Never edit a migration that has been applied: commit 166672a changed `001_schema.sql` after it was applied, so its
  fixes never reached the database (019 re-applies them). A missing `)` in `tests/db_test.sql` had also hidden that and
  the 60 lines of tests after it; run the tests with `-v ON_ERROR_STOP=1` so a broken line stops the run.

## What I learned about the current setup

**TeamUp** (account "SF Tsunami Water Polo"; James only has Dashboard / Calendar / Reports / My Account, so prices and memberships are not visible to him):
- Two events per practice: "Water Polo Practice" (**28 spots**) and "Goalie - Water Polo Practice" (**4 spots**).
- Tue and Thu **6:45-8:30 PM**, goalies start **7:00 PM**, at **Martin Luther King Jr. Pool**. Saturday **10:00 AM-12:00 PM** at **CCSF** (seen on Dec 5; unclear if weekly).
- James says: payment happens when you click a practice. Memberships are **annual, quarterly, monthly, each giving 8 practices per month while active** (first said 10), plus drop-in.

**Fog app** (read only, via screenshots and network requests; no data collected):
- Supabase tables: `practices`, `practice_signup_counts` (view), `practice_roster` (view), `practice_waitlist` (view with `place`), `signups`, `waitlist`, `goalie_alerts`, `admin_invites`, `invite_requests`, `settings`, `no_shows`. Fonts: Bebas Neue + DM Sans.
- UI: All / My practices tabs; cards with date block, venue, time, address, optional coach note, avatars + "N going" + roster; dark "signups" panel with Field (x/24) and Goalies (x/4) meters; "Switch to Goalie - Free", "Cancel spot", "Free cancellation until ..." banner; signups open at a set time ("Opens in 2d 18h"); Account page (profile, phone, USAW member #/expiry, birthday, emergency contact, code of conduct, email, password, payment history with All/Paid/Refunded filter and receipts); user chip with a "DROP IN" tag.
- Do **not** copy Fog's logo or name. Tsunami branding only.
- The app's look matches tsunamipolo.org (WordPress.com, Twenty Twenty-Four theme): the team logo from the WordPress media
  library (header and home-screen icons in `site/icons/`), cream page `#fffaf2`, the logo's greens `#539376` and `#9cc0b1`
  (links use the darker `#3a7259` so small text passes contrast), Playfair Display headings, Jost text, Inter for the team
  name, and light-green buttons with dark text. The colour tokens are at the top of `site/styles.css`.
- Not built yet: goalie alerts, invite requests, email/text notifications. (Built since: tiers, member list, invoices
  with partial refunds, events, invites, agreements with versions.)

## Things to confirm with James before launch

Answered ones are listed under Status. Still open (also in README, Open questions): review the privacy policy draft;
which tiers to add; the Stripe account and dashboard access; Google sign-in; an email sender; TeamUp export
columns and pass types.

## Deploy checklist (for the README)

1. Create a Supabase project. Run `001_schema.sql` (SQL editor or `supabase db push`). Enable the `pg_cron` extension and schedule `expire_holds()`.
2. Auth: enable email + (optional) Google. Set the site URL and redirect URLs.
3. Stripe: create an account, stay in **test mode** first. Enable receipts (Settings, Emails). Configure the **Billing Portal** (Settings, Billing, Customer portal). Add a webhook endpoint pointing at `https://<project>.supabase.co/functions/v1/stripe-webhook` for `checkout.session.completed`, `customer.subscription.created|updated|deleted`, `invoice.paid`, `charge.refunded`, `refund.failed`, `refund.updated` (README, Remaining setup, has the full list).
4. `supabase secrets set STRIPE_SECRET_KEY=... STRIPE_WEBHOOK_SECRET=... SITE_URL=https://...` then `supabase functions deploy`.
5. Sign up, make yourself a coach, then in Coach tools add the plans and set the drop-in price.
6. Run a test-card payment ($ test card 4242 4242 4242 4242), a refund, a waitlist promotion and a membership purchase before going live.

## Earlier prototype (still live)

A claude.ai artifact version (no real payments; manual "I have paid" + coach confirmation) is published at https://claude.ai/artifact/EX9cmy7FF51WPT8wvwhvzW. It is a UI reference only and will be retired once this replaces it.
