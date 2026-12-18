# TeamUp gaps: late booking, account credit, pauses, packs, notes, roster tools, reports, alerts, waiver

Approved by James on Dec 14, 2026 ("sounds right, go ahead"). Built on branch `project-files`. Nothing is deployed
until James says so. Email is out of scope (no provider yet).

## Why

These are the gaps left in `TEAMUP_AUDIT.md` that James picked (items 2, 3, 4, 5, 6, 7, 8, 10 and 11 of the gap list).
The goal is still to match how TeamUp works today, so moving off it changes as little as possible for players.

## Goals

1. **Players book after the start.** Players can book themselves until 3 days after a session starts, like
   TeamUp. Admins can change that window in the settings. A late booking costs and counts the same as any other
   (a membership practice still counts toward the 8 a month). There is no waitlist once a session has started.
2. **Account credit.** Each person has a money balance. Admins add or remove credit with a note, and can turn a
   refund into credit. Credit pays one-off charges only: drop-ins, Olympic Club, bootcamps, events, owed tabs and the
   bootcamp pack, never membership renewals (Stripe bills those). It is used automatically: if it covers the whole
   price the booking is paid at once, and otherwise the card pays the rest. Credit held for an unpaid booking comes
   back if the hold expires or the booking is cancelled. A refund of a booking paid partly with credit gives the
   credit part back as credit. TeamUp balances carry over automatically once the person is linked.
3. **Membership pause.** An admin picks start and end dates. The membership covers nothing during the pause. The next
   Stripe charge moves later by the pause's length (Stripe `trial_end`, no proration). An annual or TeamUp-billed
   membership's end date moves later by the same number of days. A pause that has not started can be removed, and
   an active one can be ended early; either way the billing shift matches the days actually paused.
4. **Liability waiver.** USA Water Polo publishes no club template; it recommends clubs get a release, and its club
   insurance covers practices supervised by a USA Water Polo certified coach. We write an original plain-language
   draft in `docs/waiver-draft.md`. James has it reviewed and publishes it through Coach tools > Agreements; the app
   already requires agreements before booking.
5. **Staff roster tools.** Coaches and admins get "Download roster" (a CSV file) and "Copy emails" for a practice.
6. **Separate notes.** Players fill in medical notes and allergies separately in their profile. Admins keep a
   staff-only general note per person that players never see; coaches and admins read it on the roster. TeamUp's
   customer notes show in it for linked people.
7. **Bootcamp pack.** Players can buy a pack: $65 for 4 bootcamps, never expires, one per person ever (a pack bought
   in TeamUp counts). Price, size and on-sale are admin settings.
8. **Phone alerts.** Players switch on alerts in their account (on iPhone, only after adding the app to the Home
   Screen). An alert goes out when they are moved in from the waitlist, when a spot is held for them to claim, and
   when a practice they are on is changed or cancelled.
9. **Reports.** Renewals due in the next 30, 60 or 90 days with the expected total; upcoming birthdays (month and day,
   no birth year); credit balances; current and upcoming pauses.

## Non-goals

- Email sending (no provider yet).
- Credit toward membership renewals.
- Players pausing their own membership.
- A waitlist after a session starts.

## Anti-goals

- Credit that could be spent twice, or a balance below zero.
- A pause that leaves Stripe charging for the paused days, or that silently gives a whole free month.
- Staff notes readable by the player they are about.
- Any secret (Stripe keys, the push private key) in the repo.

## Constraints

- All rules live in the database (CLAUDE.md). The Edge Functions and the site only call database functions.
- New migrations only (027 onward); never edit an applied migration. Extend `tests/db_test.sql`, the function tests
  and the site smoke test, and keep the exact list of functions signed-in users can run.
- Stripe test mode only.
- New functions start closed (017): grant `execute` to `authenticated` explicitly where players need them.
- Lock order: practice first, then the member's month (`lock_membership_bucket`), then the person's credit.

## Approaches considered

- **Credit as Stripe customer balance vs. our own ledger.** Stripe's customer balance only applies to invoices, and
  one-off bookings use Checkout payments, so it would not cover drop-ins. Chosen: our own ledger (one row per change,
  balance = sum), with a per-person lock so it can't be spent twice.
- **Pause with Stripe `pause_collection` vs. moving `trial_end`.** `pause_collection` voids whole invoices, so a
  2-week pause over a renewal date would give a free month (or a free quarter). Chosen: move the next charge later by
  the pause's length with `trial_end`, which is exact.
- **Push via a third-party service vs. Web Push with our own keys.** Chosen: standard Web Push (VAPID) from an Edge
  Function, run every minute by `pg_cron` like the money check; no new vendor and no per-message cost.

## Left to the builder

Table and function names, the CSV columns, the wording on screens, how the reports look, and the split into
migrations.

## Change, Dec 15: bootcamp packs

James, after the first build: "people will likely buy more than one pack but not more than one per bootcamp (we will
likely run 1-2 per year)" and "for packs we should refund pro-rata".

- **One pack per person per bootcamp.** A bootcamp is not a record of its own (sessions are marked as bootcamps, with
  no grouping), so Setup gets a name for the bootcamp the pack is sold for ("Spring 2027"). A purchase keeps that name.
  A person can have one paid pack per name; when admins set the next bootcamp's name, everyone may buy one more.
  Sessions still never expire. TeamUp packs no longer block a purchase: they were for earlier bootcamps.
- **Refunds are pro-rata.** An admin refunds a pack, not an amount. The refund is the unused sessions' share of what was
  paid: unused / sessions × the card part back to the card (or all of it as account credit), and the same share of any
  account credit used goes back as account credit. Unused means not used or booked; a booked session stays. Those
  unused sessions come off their account. A pack is refunded once; a refunded pack no longer counts against the
  one-per-bootcamp limit. Paying by amount (the Payments screen's ordinary Refund) is refused for pack payments.
- Approaches considered for "which bootcamp": a name in Setup (chosen: one field, admins already set up each bootcamp);
  tying packs to bootcamp sessions by name (needs every session named the same, and the pack would stop working at
  other bootcamps, which breaks "never expires"); a time limit such as one pack per 4 months (guesses at the calendar).
