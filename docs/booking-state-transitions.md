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
5. One active booking per player, one Stripe payment per paid booking, and one payment record for it.

And once Stripe and the workers have caught up:

6. Every payment Stripe took is kept for exactly one confirmed booking, or returned in full. The database's record
   of money returned matches Stripe's.

## Tests

`tests/functions/booking_sequences_test.ts` generates repeatable random sequences against one small practice (two
field spots, one goalie spot, five players). The steps are: claims, Checkout opened and paid (including late, twice,
or after cancelling), the same Stripe event delivered again, cancellations by the player or a coach (with the refund
sent at once or left for the worker), lapsed holds, the hold and refund workers, limits moved up and down, and Stripe
dropping a refund request. It checks rules 1–5 after every step and rule 6 once the run settles. It also fails if
the runs stop reaching key states, such as a waitlist promotion or a refused payment.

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

Not yet covered: members and credits, more than one practice per player, and practice moves or cancellations.
