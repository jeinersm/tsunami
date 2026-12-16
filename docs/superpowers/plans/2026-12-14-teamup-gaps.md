# TeamUp gaps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the nine TeamUp gaps James picked: late booking, account credit, membership pause, bootcamp pack,
separate notes, staff roster tools, reports, phone alerts and a draft waiver.

**Architecture:** Each gap is one new migration (027 to 033) holding its rules, plus the Edge Function and site code
that calls them. Credit plugs in at one point, `use_account_credit`, called when a booking is made and again before
Checkout, so every payment path (new booking, waitlist promotion, owed tab) gets it. Phone alerts are queued by
database triggers and sent every minute by a new `send-push` Edge Function.

**Tech Stack:** Postgres (Supabase), Deno Edge Functions, `npm:stripe@17.7.0`, `npm:web-push`, plain JS site.

**Spec:** `docs/superpowers/specs/2026-12-14-teamup-gaps-design.md`

## Global Constraints

- Rules live in the database; Edge Functions and the site only call database functions.
- New migrations only (027 onward). Never edit 001–026.
- New functions are closed by default: `revoke execute ... from public, anon, authenticated`, then grant to
  `authenticated` only the ones players or staff call. Update the exact list in `tests/db_test.sql` (section 017).
- Admin-only functions check `is_admin()` ("Admins only."); staff functions check `is_staff()`.
- Lock order: practice row, then `lock_membership_bucket`, then `lock_account_credit`.
- Every foreign key gets an index (a DB test enforces it).
- Stripe test mode only. No secrets in the repo (VAPID private key is a Supabase secret).
- Money is in cents (`int`). Dates shown to people are Pacific.

## Review Focus

1. Two bookings at once spending the same credit: the second must see the lower balance (per-person lock).
2. A held booking paid partly with credit that expires or is cancelled unpaid must return exactly that credit.
3. A refund of a booking paid partly with credit returns the credit share as credit and refunds only the card share.
4. A pause over a renewal date must move the next Stripe charge by exactly the paused days, and removing or ending
   it early must move it back.
5. A player must never read staff notes, other people's push subscriptions, or other people's credit.

---

### Task 1: Separate notes and staff roster tools (027_notes_roster.sql)

**Files:** Create `supabase/migrations/027_notes_roster.sql`; modify `site/app.js`, `site/styles.css`,
`tests/db_test.sql`, `tests/site/fake-supabase.js`, `tests/site/smoke.cjs`.

**Interfaces — produces:**
- `profiles.allergies text` (player-editable like `medical_notes`; required in the same way by `profile_missing`).
- `public.staff_notes(user_id uuid pk -> profiles, note text, updated_by uuid, updated_at timestamptz)`, RLS on, no
  policies, revoked from anon and authenticated.
- `public.coach_set_staff_note(p_user uuid, p_note text) returns void` — admins only; empty note deletes the row;
  logged in the activity log.
- `public.staff_roster(uuid[])` recreated with three more columns: `email text`, `allergies text`, `staff_note text`
  (the staff note, plus "From TeamUp: …" with the linked TeamUp customer's notes).
- `public.coach_member_note(p_user uuid) returns jsonb {note, teamup_note}` — staff.
- `confirm_my_profile` and `my_data` carry `allergies`.

- [ ] Tests (db): a player saves allergies through `confirm_my_profile`; a player cannot select from `staff_notes`
      or call `coach_set_staff_note`; a coach cannot set a note ("Admins only."); an admin sets one and
      `staff_roster` returns it with `email` and `allergies`; an empty note removes it.
- [ ] Site: profile form gets an Allergies field next to Medical notes; roster rows and check-in details show
      allergies and the staff note; admin member view edits the staff note; check-in screen and coach roster get
      "Download roster" (CSV: first name, last name, pronouns, role, status, paid, checked in, team, phone, email,
      allergies, medical notes) and "Copy emails" (comma-separated, confirmed people only).
- [ ] Smoke: the roster buttons render for coach and admin; the CSV has the header row above; players see no staff
      note anywhere.

### Task 2: Late booking (028_late_booking.sql)

**Interfaces — produces:**
- `settings.late_booking_hours int not null default 72 check (>= 0)` — players may book until `starts_at` plus this.
- `claim_spot`: refuses after `starts_at + late_booking_hours` ("Booking for this closed 3 days after it started.");
  after `starts_at`, a full list refuses instead of waitlisting ("This one has started and is full."). Before that,
  unchanged.
- `join_problem`: staff (admins and coaches) skip invite-only and not-open-yet checks again (024 left admins out).
- Practices list on the site shows sessions that started within the window under "Book a session you went to".

- [ ] Tests: booking 1 hour after the start works and is priced like before; booking after 72 hours is refused;
      after the start a full list refuses, not waitlists; an admin can book an invite-only session; setting
      `late_booking_hours = 0` restores the old cut-off at the start.

### Task 3: Account credit (029_account_credit.sql)

**Interfaces — produces:**
- `public.account_credit(id bigint identity pk, user_id uuid -> profiles, cents int <> 0, reason text check in
  ('added','removed','refund','used','returned','teamup'), note text, signup_id uuid -> signups, pack_purchase_id
  uuid, payment_id uuid -> payments, created_by uuid -> profiles, created_at timestamptz)`; RLS: a player reads own rows.
- `public.account_balance(p_user uuid) returns int` = TeamUp opening balance (latest `teamup.account_credits.balance_cents`
  for the linked customer's email, until a `teamup` row is written) + sum(cents). Never negative.
- `public.lock_account_credit(p_user uuid)` — advisory lock, revoked.
- `signups.credit_cents int not null default 0` — credit already put toward this signup.
- `public.use_account_credit(p_signup uuid) returns public.signups` — locks, takes `least(balance, amount_cents)`,
  writes a `used` row, moves it from `amount_cents` to `credit_cents`; if `amount_cents` reaches 0 it confirms a
  pending signup (`paid_via = 'credit_account'`) or settles an owed one. Revoked from authenticated; called by
  `claim_spot` and by `create-checkout` (service role) before making a Checkout.
- Trigger: a signup going from pending to cancelled with `credit_cents > 0` writes a `returned` row and zeroes it.
- `cancel_signup_db`: on a refund percentage > 0, writes a `refund` row for that share of `credit_cents`.
- `reprice_my_holds`: keeps `credit_cents`, returns any excess when the price falls below it.
- `public.coach_change_account_credit(p_user uuid, p_cents int, p_note text) returns int` — admins; note required;
  refuses a balance below 0; returns the new balance.
- `public.coach_refund_as_credit(p_payment uuid, p_cents int, p_note text) returns int` — admins; no Stripe call;
  limited to what is left of the payment after refunds and earlier credit refunds.
- `public.my_account_credit() returns jsonb {balance, entries[]}`; `public.coach_account_credit(p_user) returns
  jsonb` (admins).
- `create-checkout` practice path: calls `use_account_credit` first; answers `{paid: true}` when credit covered it.

- [ ] Tests: covered booking confirms at once and the balance drops; partial credit lowers the Checkout amount;
      two pending holds can't spend the same credit; expiry and cancel of an unpaid hold return it; full refund
      returns the credit share; coach cannot change credit; refund-as-credit can't exceed the payment; TeamUp
      balance appears for a linked person.
- [ ] Function test: practice Checkout with partial credit uses the lowered amount; full credit returns `paid`.
- [ ] Site: Account page shows the balance and history; admin member view adds or removes credit; payment rows
      in Coach tools get "Refund as credit"; the price line shows "$X from your credit".

### Task 4: Membership pause (030_membership_pause.sql + `pause-membership` function)

**Interfaces — produces:**
- `public.membership_pauses(id uuid pk, user_id uuid -> profiles, starts_on date, ends_on date check (ends_on >=
  starts_on), note text, shift_days int not null default 0, created_by uuid, created_at, removed_at timestamptz)`.
- `public.paused_on(p_user uuid, p_at timestamptz) returns boolean` (Pacific date inside a live pause).
- `member_covers`: false while paused (membership purchase terms still see the membership as theirs).
- `public.coach_save_pause(p_user uuid, p_starts date, p_ends date, p_note text) returns jsonb {id, shift_days,
  stripe_subscription_id}` — admins; no overlap; refuses a start in the past.
- `public.coach_end_pause(p_pause uuid) returns jsonb` — removes one that hasn't started, or ends an active one
  today; returns the new shift.
- `public.pause_shift_applied(p_pause uuid, p_days int)` — records what Stripe now has (service role).
- `once`, `teamup` and `coach` memberships: `current_period_end` moves by the change in shift inside the database.
- Edge Function `pause-membership` (admins, two-step): calls the database, then for Stripe subscriptions sets
  `trial_end = current trial_end or period end + delta days`, `proration_behavior: 'none'`, then records it.

- [ ] Tests (db): practices during a pause are priced as drop-ins; outside it, covered; overlap refused; ending
      early shortens the shift; an annual membership's end moves by the pause length.
- [ ] Function test: a 14-day pause moves `trial_end` by 14 days; removing it moves it back.

### Task 5: Bootcamp pack (031_bootcamp_pack.sql)

**Interfaces — produces:**
- `settings.pack_price_cents int default 6500`, `settings.pack_sessions int default 4`, `settings.pack_on_sale
  boolean default true`.
- `public.pack_purchases(id uuid pk, user_id, price_cents, credit_cents, amount_cents, status check in
  ('pending','paid','cancelled'), stripe_session_id, hold_expires_at, credit_id uuid -> credits, created_at, paid_at)`.
- `credits.source` also allows `'pack'`; `payments.kind` also allows `'pack'`.
- `public.pack_problem(p_user uuid) returns text` — not on sale, already bought (a paid pack, a pending one, or a
  TeamUp pack credit whose `teamup_pack` names a bootcamp pack).
- `public.start_pack_purchase(p_user uuid) returns public.pack_purchases` (service role) — applies credit; if it
  covers the price, pays at once and grants the credits.
- `public.complete_pack_purchase(p_purchase uuid, p_payment_intent text, p_amount int, p_receipt text)` — webhook;
  grants a `credits` row (`kinds {bootcamp}`, `granted = pack_sessions`, `source 'pack'`) and a `payments` row.
- `expire_holds` cancels expired pending purchases (the credit trigger returns credit).
- `create-checkout` with `{pack: true}`; webhook `checkout.session.completed` with `metadata.kind = 'pack'`.

- [ ] Tests: buy once, refused twice, refused after a TeamUp pack; credit-covered purchase needs no Stripe;
      completion grants 4 bootcamp credits; webhook test for the pack path.
- [ ] Site: "Bootcamp 4-pack — $65" card on the Account page while on sale and not bought.

### Task 6: Reports (032_reports_more.sql)

**Interfaces — produces (admins):**
- `public.coach_renewals(p_days int) returns table (user_id, name, plan, amount_cents, renews_on date, source)` —
  Stripe subscriptions renewing (not cancelling) within the window, discounts applied; annual memberships ending.
- `public.coach_birthdays(p_days int) returns table (user_id, name, month_day text, days int)` — no birth year.
- `public.coach_credit_balances() returns table (user_id, name, balance_cents)` — nonzero balances.
- `public.coach_pauses() returns table (id, user_id, name, starts_on, ends_on, note)` — current and upcoming.

- [ ] Tests for each window and ordering; coaches refused. Site: four sections on the Reports tab.

### Task 7: Phone alerts (033_push_alerts.sql + `send-push` function + `site/sw.js`)

**Interfaces — produces:**
- `public.push_subscriptions(id bigint pk, user_id, endpoint text unique, p256dh, auth, created_at, failures int)`.
- `public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void`,
  `public.remove_push_subscription(p_endpoint text) returns void` (players).
- `public.push_outbox(id bigint pk, user_id, title, body, url, created_at, sent_at, attempts, last_error)`.
- Trigger on `email_outbox` insert: kinds `promoted`, spot-held and practice changed/cancelled queue a push for
  people with a subscription.
- `public.push_batch(p_limit int) returns jsonb` / `public.push_done(p_id bigint, p_ok boolean, p_error text,
  p_gone_endpoints text[])` — service role.
- `send-push` Edge Function (token header like money-check), `npm:web-push`, secrets `VAPID_PUBLIC_KEY`,
  `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`; scheduled every minute by `pg_cron` through `pg_net`.
- Site: `sw.js` (push and notification click), Account "Phone alerts" switch, iPhone Home Screen hint.

- [ ] Tests: queueing per kind, only for subscribed people; RLS on both tables; function test with a fake sender
      that drops gone endpoints.

### Task 8: Waiver draft and docs

- [ ] `docs/waiver-draft.md`: original plain-language release (assumption of risk, fitness, release and
      indemnity, medical treatment, rules and coaches' instructions), marked as a draft for legal review.
- [ ] HANDOFF.md, README.md (check counts, secrets, cron), TEAMUP_AUDIT.md rows updated.

### Task 9: Full verification

- [ ] DB tests on a fresh database, `deno task check`, function tests, smoke test, browser check on a phone size.
