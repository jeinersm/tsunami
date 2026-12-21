# Practice booking transitions

How a practice booking (a row in `signups`) moves between states, what may move it, and the rules that hold
whatever order things happen in. The database decides every move; the Edge Functions and the site only ask.
Refunds after a cancellation are described in [payment-state-transitions.md](payment-state-transitions.md).

## States

| State | Meaning | Counts against the limit |
| --- | --- | --- |
| `pending` | A spot held for the player until `hold_expires_at`, waiting for payment or a claim | Only while the hold is live |
| `confirmed` | Booked: paid, covered by a membership or credit, or marked paid | Yes |
| `waitlist` | Waiting for a spot in this role, in the order they joined (`created_at`, then `id`) | No |
| `cancelled` | Ended; `cancel_reason` says why: `self`, `withdrew`, `coach`, `expired`, `practice_cancelled`, `blocked` | No |

A player has at most one booking per practice that is `pending`, `confirmed` or `waitlist` (`signups_one_active`).

## Moves

| From | To | What moves it |
| --- | --- | --- |
| — | `pending` / `confirmed` | `claim_spot` when a spot in the role is free (confirmed when nothing is owed) |
| — | `waitlist` | `claim_spot` when the role is full |
| `waitlist` | `pending` / `confirmed` | `promote_waitlist`, earliest first, skipping anyone who owes for a session |
| `pending` | `confirmed` | `confirm_paid` (Stripe Checkout), `claim_held_spot` (nothing to pay), account credit |
| `pending` | `cancelled` (`expired`) | The hold worker (`expire_holds`, every 5 minutes), or the next `claim_spot` at that practice |
| `cancelled` (`expired`) | `confirmed` | A late payment for that hold, if a spot is still free and the player has not booked again |
| any active | `cancelled` | `cancel_signup_db` (player or coach), cancelling the practice |

Whenever a spot frees (a cancellation, an expired hold, a raised limit), `promote_waitlist` runs for that practice.

A payment `confirm_paid` cannot honour is recorded and returned by the webhook. The reasons are `duplicate` (already
booked), `closed`, `full`, `cancelled` (the booking was withdrawn or cancelled) and `rebooked` (the hold lapsed
and the player has booked this practice again).

## Rules

These hold after every step:

1. Confirmed bookings plus live holds never exceed the role's limit, and a limit can't be lowered below them.
2. Once lapsed holds are cleared, nobody waits for a role that has a free spot.
3. The waitlist moves in order: whoever is given a spot is the longest-waiting player who hasn't cancelled.
4. A new claim gets a spot only when everyone already waiting for that role has one.
5. One active booking per player per practice, one Stripe payment per paid booking, and one payment record for it.
6. Every confirmed booking is paid in full: by a membership or a session credit, or by card and account credit
   together.
7. A paid booking that is cancelled gets the published share back: all of it when the club cancels or the player
   cancels more than a day ahead; inside the day, a member or session credit gets the session back, and card or
   account credit gets the practice's late-refund percentage.
8. A member never uses more covered practices in a month than their plan allows.
9. Session credits and account balances never go below zero, and the account-credit ledger agrees with the bookings:
   whatever has left a player's balance is on their bookings, less what cancellations gave back.

And once Stripe and the workers have caught up:

10. Every card payment keeps exactly its booking's share: all of it for a confirmed booking, what the cancellation
    didn't refund for a cancelled one, and nothing for a payment that pays for no booking. The database's record of
    money returned matches Stripe's.
11. A cancelled booking gives back its refund share of the account credit on it, once.

## Tests

`tests/functions/booking_sequences_test.ts` generates repeatable random sequences against two small practices (two
field spots and one goalie spot each), one two days away and one inside the late-cancellation window. Six players
book both: two pay by card, two are members with a one-practice monthly limit, one has a session credit, and two have
account credit (one member has both). The steps are: claims, Checkout opened (spending any account credit first, as
`create-checkout` does) and paid (including late, twice, or after cancelling), the same Stripe event delivered
again, cancellations by the player or a coach (with the refund sent at once or left for the worker), lapsed holds,
the hold and refund workers, limits moved up and down, account and session credit granted, a whole practice
cancelled, and Stripe dropping a refund request. It checks rules 1–9 after every step and all of them once the run
settles. It also fails if the runs stop reaching key states, such as a waitlist promotion, a member past their limit,
account credit paying part of a booking, or a cancelled practice with bookings.

To check the checks, four bugs were planted one at a time: members getting one practice past their limit, a lapsed
hold keeping the account credit it gave back, a practice cancellation ignoring bookings paid with account credit (as an
older version did), and late cancellations refunding cards in full. The sequences caught each one.

CI runs 40 sequences. `SEQUENCE_SEED=n` replays one, and `SEQUENCE_RUNS=2000` searches wider. A failure names its
seed and every step that led to it. The concurrency suite (`tests/rush/rush_test.py`) covers the same rules when
players act at the same instant.

The sequences found three problems, fixed in `20261221070000_late_payment_for_cancelled_booking.sql` and
`20261221071000_claim_respects_waitlist.sql`:

- **A late payment after booking again.** If a player's hold lapsed, they booked again, and then they paid the old
  Checkout, the webhook failed on every retry and the money was never returned.
- **A second payment after cancelling.** A second Checkout paid after the player cancelled brought the booking back
  and dropped the refund still owed on the first payment.
- **A lapsed hold before the hold worker ran.** A claim cancelled the claimer's own lapsed hold without moving the
  waitlist, which could leave people waiting with a spot free. A new claim in that gap could also take the spot
  ahead of them.

Members, session and account credit, and practice cancellations found no new problems in 1,000 sequences.

Not yet covered: bootcamp packs, membership pauses and cancellations, discount codes, and moving a practice's time.
