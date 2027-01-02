# What the system promises

The promises the booking and payment system keeps, each with the checks that prove it. A promise here is something
that must hold whatever order things happen in: two taps at once, Stripe sending a message twice or late, a request
lost halfway, a worker that stops.

**How they are proved.** These kinds of test, all against the real database with only Stripe faked:
- **Generated sequences** (`tests/functions/booking_sequences_test.ts`): 40 random but repeatable runs of everything
  players, coaches, Stripe and the workers can do, with every rule checked after every step. Bugs planted on purpose
  are caught (see [booking-state-transitions.md](booking-state-transitions.md#tests)).
- **Generated membership histories** (`tests/functions/membership_sequences_test.ts`): 60 repeatable runs of joining,
  renewing, declining, changing plans, canceling and refunding, with Stripe's messages late, twice and in any order.
- **Generated registration and tournament histories** (`tests/functions/registration_sequences_test.ts`,
  `tests/functions/tournament_sequences_test.ts`): from a new account to paying, and tournament spots and refunds. Some
  runs lose the database's answers.
- **Concurrency** (`tests/rush/rush_test.py`): up to 40 players acting at the same instant, and 20 doing anything at
  random for 12 seconds.
- **Access** (`tests/access/access_test.py`): a visitor, a player and an admin without two-step sign-in try to reach
  someone else's data through every table and function.
- **Examples**: one test per case in `tests/db_test.sql` and `tests/functions/`.

Each proof below is written as a file and the name of a check in it. `tests/functions/invariants_doc_test.ts` fails
if a named check no longer exists, so this page can't point at a test that was renamed or removed.

## Spots and the waitlist

| Promise | Proved by |
|---|---|
| A practice never holds more players than it has spots. | `tests/functions/booking_sequences_test.ts` › "1. Never more players than spots"; `tests/rush/rush_test.py` › "exactly 13 got a spot" |
| A limit can't be lowered below the players already in. | `tests/functions/booking_sequences_test.ts` › "limit change refused" |
| The waitlist moves in the order people joined, and nobody waits while a spot is free. | `tests/functions/booking_sequences_test.ts` › "3. The waitlist moves in order"; `tests/functions/booking_sequences_test.ts` › "2. Nobody waits for a free spot"; `tests/rush/rush_test.py` › "moved up, in order" |
| A player holds at most one booking per practice, however fast they tap. | `tests/functions/booking_sequences_test.ts` › "5. One booking per player per practice"; `tests/rush/rush_test.py` › "each player holds at most one place" |
| A membership covers a practice only within its monthly limit. | `tests/functions/booking_sequences_test.ts` › "member past their limit" |

## Payments

| Promise | Proved by |
|---|---|
| Every confirmed booking is paid in full, and only once. | `tests/functions/booking_sequences_test.ts` › "7. Every confirmed booking is paid in full" |
| A Stripe payment is recorded once and pays for at most one booking; a second one is returned. | `tests/functions/booking_sequences_test.ts` › "6. One Stripe payment per paid booking"; `tests/functions/webhook_test.ts` › "paying twice for one spot (two Checkout tabs) refunds the second payment"; `tests/db_test.sql` › "a second payment for the same spot is refused as duplicate" |
| Every Stripe message changes things once, however many times it arrives. | `tests/functions/webhook_test.ts` › "invoice.paid records the membership payment once"; `tests/functions/webhook_test.ts` › "a failed renewal is recorded once and emails once" |
| A discount code is never used more times than it allows. | `tests/functions/booking_sequences_test.ts` › "9. A discount code is never used more times"; `tests/db_test.sql` › "009: a code at its usage limit is turned down" |
| The database's record of money matches Stripe's, and any difference is reported. | `tests/functions/booking_sequences_test.ts` › "12. Every booking payment keeps exactly its booking"; `tests/functions/money_check_test.ts` › "a charge the app never recorded, and a recorded payment Stripe doesn" |

## Refunds and credit

| Promise | Proved by |
|---|---|
| A canceled booking gets back exactly the published share, never more than was paid. | `tests/functions/booking_sequences_test.ts` › "8. A paid booking that is canceled gets the published share back"; `tests/functions/refunds_test.ts` › "money given back before the cancellation is not given back twice" |
| A refund is sent and recorded once, however often a click, a worker or Stripe repeats. | `tests/functions/refunds_test.ts` › "a refund Stripe made but the app never recorded is recorded by the retry, not made again"; `tests/functions/refunds_test.ts` › "a coach refunds part of a payment, a retried click refunds once"; `tests/db_test.sql` › "the same refund arriving again from the webhook is recorded once" |
| A refund that fails is never counted as money returned, and staff see it. | `tests/functions/refunds_test.ts` › "a cancellation refund that fails before settlement never posts money or retries"; `tests/functions/refunds_test.ts` › "fails days later is undone once and shown to coaches" |
| Session credit and account balances never go below zero, and the credit ledger always adds up. | `tests/functions/booking_sequences_test.ts` › "10. Session credits and account balances never go below zero"; `tests/functions/booking_sequences_test.ts` › "11. The account-credit ledger agrees" |
| A pack refund returns the unused sessions' share and takes those sessions away. | `tests/functions/booking_sequences_test.ts` › "14. A pack refund returns the unused sessions"; `tests/functions/pack_test.ts` › "a finished pack refund that fails later leaves its card share to give back, and only once" |

## Who can do what

| Promise | Proved by |
|---|---|
| Signed-out visitors can read no table, and can call three functions: one returns a visitor's letter to whoever has its link, one only adds an error report, and one only adds a request for help. | `tests/db_test.sql` › "rule: signed-out visitors can run three functions" |
| A spot booked in TeamUp from here shows only after TeamUp says yes, and a lost answer never books twice. | `tests/functions/teamup_signup_test.ts` › "an answer that got lost: TeamUp is asked what it has, and it isn't booked twice" |
| While practice signups are in TeamUp, only players an admin named can book, pay for a practice or buy a membership here. | `tests/db_test.sql` › "...or join a waitlist"; `tests/db_test.sql` › "...and only they move off a waitlist" |
| Coach and admin powers need two-step sign-in in that session. | `tests/db_test.sql` › "an admin without two-step reads no one" |
| Every function players or visitors can call has been read and listed with the check it makes. | `tests/callable_functions_test.sql` › "callable_functions.txt" |
| Players change bookings, payments and credit only through database functions. | `tests/db_test.sql` › "rule: the only write policies are a player"; `tests/functions/architecture_test.ts` › "rule: the site writes tables directly only for the staff settings it edits" |
| Only coaches (with two-step sign-in) and active players who have attended a practice can read club plays, and only coaches can change them. | `tests/db_test.sql` › "plays: a player who has been to a practice sees the plays, the plan and a play"; `tests/db_test.sql` › "plays: booked for a first practice, and been to a party, is not enough, and says nothing else"; `tests/db_test.sql` › "plays: a coach without two-step sign-in can''t change them" |
| Private coach skill notes are readable only by the player they are about and coaches with two-step sign-in, and are removed when an account closes. | `tests/db_test.sql` › "skills: another player sees none of player 1''s notes or statuses"; `tests/db_test.sql` › "skills: coach without two-step sign-in cannot read or write notes"; `tests/db_test.sql` › "skills: closing an account removes skill statuses and notes" |
